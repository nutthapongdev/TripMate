import { safeLink } from './model.js';

const googleMapsHosts = new Set(['google.com', 'www.google.com', 'maps.google.com',
  'google.co.th', 'www.google.co.th', 'maps.google.co.th',
  'google.co.jp', 'www.google.co.jp', 'maps.google.co.jp']);

export function coordinates(value) {
  const parts = String(value ?? '').trim().split(',');
  if (parts.length !== 2 || !parts.every((part) => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(part.trim()))) return null;
  const [latitude, longitude] = parts.map(Number);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

export function shortMapsLink(value) {
  const safe = safeLink(value);
  if (!safe) return '';
  const url = new URL(safe);
  if (url.port) return '';
  const isShort = (url.hostname === 'maps.app.goo.gl' && /^\/[A-Za-z0-9]+\/?$/.test(url.pathname)) ||
    (url.hostname === 'goo.gl' && /^\/maps\/[A-Za-z0-9]+\/?$/.test(url.pathname));
  if (!isShort) return '';
  url.protocol = 'https:';
  url.hash = '';
  return url.href;
}

export function isMapsLink(value) {
  if (shortMapsLink(value)) return true;
  const safe = safeLink(value);
  if (!safe) return false;
  const link = new URL(safe);
  return !link.port && googleMapsHosts.has(link.hostname) &&
    (link.hostname.startsWith('maps.') || /^\/maps(?:\/|$)/.test(link.pathname));
}

export function linkCoordinates(value) {
  if (!isMapsLink(value) || shortMapsLink(value)) return null;
  const link = new URL(value);
  for (const key of ['query', 'q', 'destination', 'daddr']) {
    const pair = coordinates(link.searchParams.get(key));
    if (pair) return pair;
  }
  let path;
  try { path = decodeURIComponent(link.pathname); }
  catch { return null; }
  const match = path.match(/!3d([+-]?[\d.]+)!4d([+-]?[\d.]+)/);
  if (match) return coordinates(match[1] + ',' + match[2]);
  return coordinates(path.match(/\/maps\/(?:place|search)\/([^/]+)/)?.[1]);
}

export function itemCoordinates(item) {
  return coordinates([item.latitude, item.longitude].join(',')) || linkCoordinates(item.link);
}

function mapsUrl(action, parameters) {
  return 'https://www.google.com/maps/' + action + '/?' +
    new URLSearchParams({ api: '1', ...parameters }).toString();
}

function mapTarget(item, destination) {
  const spot = itemCoordinates(item);
  if (spot) return [spot.latitude, spot.longitude].join(',');
  const label = [item.title, destination].filter(Boolean).join(', ').replaceAll('|', ' ');
  return Array.from(label).slice(0, 75).join('');
}

export function placeMapLink(item, destination) {
  const savedPosition = coordinates([item.latitude, item.longitude].join(','));
  if (!savedPosition && isMapsLink(item.link)) return safeLink(item.link);
  return mapsUrl('search', { query: mapTarget(item, destination) });
}

export function dayRoutes(items, destination) {
  const stops = items.map((item) => mapTarget(item, destination));
  const routes = [];
  for (let start = 0; start < stops.length - 1;) {
    let end = Math.min(start + 4, stops.length - 1);
    let url;
    do {
      const waypoints = stops.slice(start + 1, end);
      url = mapsUrl('dir', {
        origin: stops[start], destination: stops[end],
        ...(waypoints.length ? { waypoints: waypoints.join('|') } : {}),
      });
      if (url.length <= 2048) break;
      end -= 1;
    } while (end > start);
    if (end <= start) break;
    routes.push({ first: start + 1, last: end + 1, url });
    start = end;
  }
  return routes;
}

export function numberedPoints(items) {
  return items.map((item, index) => ({
    item, number: index + 1, position: itemCoordinates(item),
  })).filter(({ position }) => position);
}

export async function searchPlaces(query, signal) {
  const url = new URL('https://photon.komoot.io/api/');
  url.search = new URLSearchParams({ q: query, limit: '5' });
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('ค้นหาพิกัดไม่สำเร็จ');
  const { features } = await response.json();
  return (features ?? []).flatMap((feature) => {
    const [longitude, latitude] = feature.geometry?.coordinates ?? [];
    const position = coordinates([latitude, longitude].join(','));
    if (!position) return [];
    const { name, street, city, state, country } = feature.properties ?? {};
    const label = [...new Set([name, street, city, state, country].filter(Boolean))].join(', ');
    return label ? [{ label, ...position }] : [];
  });
}

export function mountDayMap(container, points, destination) {
  const leaflet = window.L;
  if (!leaflet) {
    container.textContent = 'เปิดแผนที่ในหน้าเว็บไม่สำเร็จ ลองเปิดเส้นทางใน Google Maps';
    return null;
  }

  const map = leaflet.map(container, { scrollWheelZoom: false, zoomControl: false });
  leaflet.control.zoom({ zoomInTitle: 'ซูมเข้า', zoomOutTitle: 'ซูมออก' }).addTo(map);
  leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
  }).addTo(map);

  const stops = points.map(({ position }) => [position.latitude, position.longitude]);
  for (let index = 1; index < points.length; index += 1) {
    if (points[index].number === points[index - 1].number + 1) {
      leaflet.polyline([stops[index - 1], stops[index]], {
        color: '#226752', weight: 3, dashArray: '7 7', opacity: 0.95,
      }).addTo(map);
    }
  }

  points.forEach(({ item, number }, index) => {
    const popup = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = number + '. ' + item.title;
    const link = document.createElement('a');
    link.href = placeMapLink(item, destination);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'เปิด Google Maps';
    popup.append(title, link);
    const marker = leaflet.marker(stops[index], {
      title: title.textContent,
      icon: leaflet.divIcon({
        className: 'trip-pin', html: String(number), iconSize: [31, 31], iconAnchor: [15, 29],
      }),
    }).addTo(map).bindPopup(popup);
    const markerElement = marker.getElement();
    markerElement?.setAttribute('aria-label', title.textContent);
  });

  if (stops.length === 1) map.setView(stops[0], 15);
  else map.fitBounds(stops, { padding: [36, 36], maxZoom: 15 });
  return map;
}
