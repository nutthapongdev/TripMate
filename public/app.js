import {
  kinds, currencies, today, dateRange, dateLabel, dayLabel, tripDates,
  amountInCents, safeLink, sumExpenses, money, sample,
} from './model.js';
import { coordinates, dayRoutes, isMapsLink, itemCoordinates, linkCoordinates, mountDayMap, numberedPoints, placeMapLink, searchPlaces, shortMapsLink } from './maps.js';
import { attachPickers, pickerField, setDateMinimum } from './pickers.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const demoKey = 'tripmate-demo-v1';
const initial = new URL(location.href).searchParams;
const state = {
  email: null, userId: null, configured: null, demo: initial.get('demo') === '1',
  trips: [], items: [], tripId: initial.get('trip'), day: initial.get('day'),
  view: 'plan', loading: true, error: '',
  invite: new URLSearchParams(location.hash.slice(1)).get('invite'), inviteError: '',
};
let demoData;
let toastTimer;
let modal;
let detailRequest = 0;
let activeMap;
let loadingDayLinks = false;
const dayLinkPositions = new Map();
const esc = (value = '') => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const activeTrip = () => state.trips.find((trip) => trip.id === state.tripId);
const currentItem = (id) => state.items.find((item) => item.id === id);
const ownsTrip = (trip) => state.demo || Boolean(state.userId && state.userId === trip.owner_id);

const errors = {
  invalid_credentials: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
  email_not_confirmed: 'ยืนยันอีเมลก่อนเข้าสู่ระบบ',
  over_email_send_rate_limit: 'กรุณารอสักครู่ก่อนขอรหัสอีกครั้ง',
  email_address_not_authorized: 'ระบบยังส่งอีเมลยืนยันไปที่อีเมลนี้ไม่ได้',
  email_exists: 'อีเมลนี้มีบัญชีอยู่แล้ว ลองเข้าสู่ระบบ',
  weak_password: 'รหัสผ่านยังไม่ผ่านเงื่อนไขความปลอดภัย',
  invalid_password: 'ใช้รหัสผ่านอย่างน้อย 8 ตัวอักษร และไม่เกิน 72 ไบต์',
  otp_expired: 'รหัสยืนยันไม่ถูกต้องหรือหมดอายุ',
  rate_limited: 'ส่งคำขอบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่',
  session_required: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง',
  not_configured: 'ระบบบัญชียังรอเชื่อมต่อ Supabase ลองใช้โหมดตัวอย่างได้เลย',
  not_found: 'ไม่พบรายการนี้หรือรายการถูกลบแล้ว',
  invalid_input: 'ตรวจสอบข้อมูลที่กรอกแล้วลองอีกครั้ง',
  connection_failed: 'เชื่อมต่อระบบไม่ได้ กรุณาลองใหม่',
  item_outside_trip_dates: 'วันที่ของรายการต้องอยู่ในช่วงวันเดินทาง',
  trip_dates_exclude_items: 'ย้ายกิจกรรมหรือรายจ่ายที่อยู่นอกช่วงวันใหม่ก่อนเปลี่ยนวันที่ทริป',
  trip_owner_required: 'เจ้าของทริปเท่านั้นที่จัดการคำเชิญและสมาชิกได้',
  invite_pending: 'มีลิงก์ที่ยังใช้งานได้อยู่ ลองเปิดหน้าชวนเพื่อนอีกครั้ง',
  invite_unavailable: 'ลิงก์นี้หมดอายุ ถูกยกเลิก หรือถูกใช้แล้ว ขอให้เจ้าของทริปส่งลิงก์ใหม่',
};

function issue(message) { return new Error(message); }
function notify(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('visible');
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3500);
}

async function api(action, data, tripId) {
  const url = new URL('/api/tripmate', location.origin);
  url.searchParams.set('action', action);
  if (tripId) url.searchParams.set('trip', tripId);
  let response;
  try {
    response = await fetch(url, data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
  } catch {
    throw issue(errors.connection_failed);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && state.email) {
      state.email = null;
      state.userId = null;
      state.trips = [];
      state.items = [];
      dialog.close();
      render();
    }
    throw issue(errors[result.code] || 'ทำรายการไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองใหม่');
  }
  return result;
}

function loadDemo() {
  try {
    const data = JSON.parse(localStorage.getItem(demoKey));
    if (Array.isArray(data?.trips) && Array.isArray(data?.items)) return data;
  } catch {}
  return structuredClone(sample);
}

function storeDemo(next) {
  try { localStorage.setItem(demoKey, JSON.stringify(next)); }
  catch { throw issue('เบราว์เซอร์ไม่อนุญาตให้บันทึกทริปตัวอย่าง'); }
  demoData = next;
  state.trips = next.trips;
  state.items = next.items.filter((item) => item.trip_id === state.tripId);
}

function syncUrl() {
  const query = new URLSearchParams();
  if (state.demo) query.set('demo', '1');
  if (state.tripId) query.set('trip', state.tripId);
  if (state.day) query.set('day', state.day);
  const fragment = state.invite ? '#invite=' + encodeURIComponent(state.invite) : '';
  history.replaceState({}, '', '/' + (query.size ? '?' + query : '') + fragment);
}

async function openTrip(id, preferredDay) {
  const trip = state.trips.find((entry) => entry.id === id);
  if (!trip) return;
  const request = ++detailRequest;
  state.tripId = id;
  const days = dateRange(trip.start_date, trip.end_date);
  state.day = days.includes(preferredDay) ? preferredDay : days[0];
  state.view = 'plan';
  state.items = [];
  state.error = '';
  state.loading = !state.demo;
  syncUrl();
  render();
  try {
    const items = state.demo ? demoData.items.filter((item) => item.trip_id === id) : await api('items', undefined, id);
    if (request === detailRequest) state.items = items;
  } catch (error) {
    if (request === detailRequest) state.error = error.message;
  } finally {
    if (request === detailRequest) {
      state.loading = false;
      render();
    }
  }
}

async function loadTrips() {
  state.loading = true;
  state.error = '';
  render();
  try {
    const preferred = state.tripId;
    const preferredDay = state.day;
    if (state.demo) demoData = loadDemo();
    state.trips = state.demo ? demoData.trips : await api('trips');
    const first = state.trips.find((trip) => trip.id === preferred) ?? state.trips[0];
    if (first) return await openTrip(first.id, first.id === preferred ? preferredDay : null);
    state.tripId = null;
    state.day = null;
    syncUrl();
  } catch (error) {
    state.error = error.message;
  } finally {
    state.loading = false;
    render();
  }
}

function button(label, action, className = 'button', data = '') {
  return '<button type="button" class="' + className + '" data-action="' + action + '" ' + data + '>' + label + '</button>';
}
const newTrip = (className = 'button primary') => button('<span aria-hidden="true">＋</span> สร้างทริป', 'new-trip', className);
const photoUrl = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e9/Mount_Fuji_view_from_Lake_Kawaguchi_2024-12-01.jpg/960px-Mount_Fuji_view_from_Lake_Kawaguchi_2024-12-01.jpg';
const photoCredit = '<a href="https://commons.wikimedia.org/wiki/File:Mount_Fuji_view_from_Lake_Kawaguchi_2024-12-01.jpg" target="_blank" rel="noopener noreferrer">ภาพโดย LMP 2001</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>';

function header() {
  return '<header class="top"><div class="wrap top-row">' +
    '<a href="/" class="brand" aria-label="TripMate"><span class="brand-icon" aria-hidden="true"></span>TripMate</a>' +
    '<div class="top-actions">' + (state.demo
      ? '<span class="demo-label">โหมดตัวอย่าง</span>' + button('ออกจากตัวอย่าง', 'exit-demo', 'button quiet')
      : state.email
        ? '<span class="account" title="' + esc(state.email) + '">' + esc(state.email) + '</span>' +
          button('ออกจากระบบ', 'logout', 'button quiet')
        : button('เข้าสู่ระบบ', 'login', 'button quiet') + button('สมัครสมาชิก', 'register', 'button primary')) +
    '</div></div></header>';
}

function landing() {
  return `<main id="main" class="wrap landing">
    <section class="landing-hero">
      <div class="landing-copy">
        <h1>แผนเที่ยว<br><em>ของเรา</em></h1>
        <p>จัดทริปทีละวัน ปักสถานที่บนแผนที่ และเก็บรายจ่ายไว้ในที่เดียว</p>
        <div class="landing-actions">
          ${button('เริ่มวางแผน', 'register', 'button primary')}
          ${button('ลองทริปตัวอย่าง', 'demo', 'button secondary')}
        </div>
      </div>
      <figure class="hero-photo">
        <img src="${photoUrl}" alt="ภูเขาไฟฟูจิเหนือทะเลสาบคาวากุจิโกะ" width="960" height="720">
        <figcaption><span>ทะเลสาบคาวากุจิโกะ</span><small>${photoCredit}</small></figcaption>
      </figure>
    </section>
  </main>`;
}

function inviteLanding() {
  const actions = state.email ? button('เข้าร่วมทริป', 'accept-invite', 'button primary') :
    button('เข้าสู่ระบบ', 'login', 'button primary') + button('สมัครสมาชิก', 'register', 'button secondary');
  return '<main id="main" class="wrap invite-page"><section class="panel">' +
    '<h1>คำเชิญเข้าร่วมทริป</h1>' +
    '<p>' + (state.email ? 'เมื่อเข้าร่วม คุณจะแก้ไขแผนเที่ยว ร้านอาหาร และรายจ่ายได้ เจ้าของทริปจะเห็นอีเมลบัญชีของคุณ' :
      'เข้าสู่ระบบหรือสมัครสมาชิกเพื่อรับคำเชิญและเริ่มวางแผนเที่ยวด้วยกัน') + '</p>' +
    (state.inviteError ? '<p class="form-error" role="alert">' + esc(state.inviteError) + '</p>' : '') +
    '<div class="landing-actions">' + actions + button('กลับหน้า TripMate', 'dismiss-invite', 'button quiet') +
    '</div></section></main>';
}

function dateTabs(trip) {
  const days = dateRange(trip.start_date, trip.end_date);
  return '<nav class="day-tabs" aria-label="เลือกวันเดินทาง">' + days.map((date, index) =>
    button('<small>วันที่ ' + (index + 1) + ' · ' + dayLabel(date) + '</small><strong>' + dateLabel(date) + '</strong>',
      'choose-day', 'day-tab' + (date === state.day ? ' selected' : ''),
      'data-id="' + date + '" aria-pressed="' + (date === state.day) + '"')
  ).join('') + '</nav>';
}

function sections() {
  return '<nav class="sections" aria-label="ส่วนต่าง ๆ ของทริป">' + Object.entries(kinds).map(([key, kind]) => {
    const count = state.items.filter((item) => item.kind === key).length;
    return button('<span class="section-icon" aria-hidden="true">' + kind.icon + '</span><span>' + kind.label + '</span>' +
      (key === 'plan' || !count ? '' : '<small>' + count + '</small>'),
      'choose-section', 'section' + (key === state.view ? ' selected' : ''),
      'data-id="' + key + '" aria-pressed="' + (key === state.view) + '"');
  }).join('') + '</nav>';
}

function visibleItems() {
  const filtered = state.items.filter((item) => item.kind === state.view &&
    (state.view !== 'plan' || item.day === state.day));
  if (state.view === 'plan') return filtered.map((item) => {
    const position = dayLinkPositions.get(shortMapsLink(item.link));
    return position && !itemCoordinates(item) ? { ...item, ...position } : item;
  }).sort((left, right) => (left.time || '99:99').localeCompare(right.time || '99:99'));
  if (state.view === 'expense') return filtered.sort((left, right) => right.day.localeCompare(left.day));
  return filtered;
}

function externalLink(url, label, className = '') {
  return '<a class="' + className + '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' +
    esc(label) + '</a>';
}

function showMobileTikTok(event, link) {
  const { userAgent, platform, maxTouchPoints } = navigator;
  const android = /Android/i.test(userAgent);
  const ios = /iPhone|iPad|iPod/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
  if ((!android && !ios) || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

  const webUrl = new URL(link.href);
  const keyword = webUrl.searchParams.get('q');
  if (!keyword) return;
  event.preventDefault();

  showModal('ค้นหาใน TikTok', '<div class="form-fields">' +
    field('คำค้น', 'tiktok_keyword', keyword, 'readonly') +
    '<p class="form-hint" role="status">คัดลอกคำค้น แล้ววางในช่องค้นหาของแอป TikTok</p>' +
    '<div class="tiktok-actions">' + button('คัดลอกคำค้น', 'copy-tiktok', 'button secondary') +
    button('เปิดแอป TikTok', 'open-tiktok', 'button primary') +
    externalLink(webUrl.href, 'ค้นหาบนเว็บ', 'button quiet') + '</div></div>',
  { type: 'tiktok', webUrl, chromeAndroid: android && /Chrome\//.test(userAgent) });
}

function openTikTokApp({ webUrl, chromeAndroid }) {
  const appPath = 'search/tabs?keyword=' + encodeURIComponent(webUrl.searchParams.get('q'));
  if (chromeAndroid) {
    location.assign('intent://' + appPath + '#Intent;scheme=snssdk1233;S.browser_fallback_url=' +
      encodeURIComponent(webUrl.href) + ';end');
    return;
  }

  const stopFallback = () => {
    clearTimeout(fallback);
    document.removeEventListener('visibilitychange', cancelWhenHidden);
    window.removeEventListener('pagehide', stopFallback);
  };
  const cancelWhenHidden = () => {
    if (document.visibilityState === 'hidden') stopFallback();
  };
  const fallback = setTimeout(() => {
    stopFallback();
    if (document.visibilityState === 'visible') location.assign(webUrl.href);
  }, 1800);
  document.addEventListener('visibilitychange', cancelWhenHidden);
  window.addEventListener('pagehide', stopFallback);
  location.assign('snssdk1233://' + appPath);
}

function itemCards(items, trip) {
  return '<div class="item-list">' + items.map((item, index) => {
    const link = safeLink(item.link);
    const expense = item.kind === 'expense';
    const info = expense ? dateLabel(item.day) + ' · ' + item.paid_by : item.time?.slice(0, 5);
    const marker = item.kind === 'plan' ? index + 1 : kinds[item.kind].icon;
    const id = 'data-id="' + esc(item.id) + '"';
    return '<article class="item-card"><div class="item-marker">' + marker + '</div><div class="item-copy">' +
      '<h3>' + esc(item.title) + '</h3>' + (info ? '<p>' + esc(info) + '</p>' : '') +
      (item.note ? '<p class="item-note">' + esc(item.note) + '</p>' : '') +
      '<div class="item-links">' +
      (!expense ? externalLink(placeMapLink(item, trip.destination), 'Google Maps', 'map-text-link') +
        externalLink('https://www.tiktok.com/search?' + new URLSearchParams({ q: item.title }),
          'ค้นหาใน TikTok', 'map-text-link tiktok-search-link') : '') +
      (link && !isMapsLink(link) ? externalLink(link, 'เปิดลิงก์') : '') +
      '</div></div><div class="item-actions">' +
      (expense ? '<strong class="item-amount">' + money(item.amount_cents, item.currency) + '</strong>' : '') +
      (item.kind === 'wish' ? button('ใส่ในแผน', 'move-item', 'button small secondary', id) : '') +
      button('แก้ไข', 'edit-item', 'button small quiet', id + ' aria-label="แก้ไข ' + esc(item.title) + '"') +
      '</div></article>';
  }).join('') + '</div>';
}

function dayMap(items, trip) {
  const points = numberedPoints(items);
  const routes = dayRoutes(items, trip.destination);
  const routesHtml = routes.length
    ? routes.map(({ first, last, url }) => externalLink(url, routes.length === 1
      ? 'ดูเส้นทางใน Google Maps' : 'Google Maps · จุด ' + first + '–' + last, 'button secondary small')).join('')
    : externalLink(placeMapLink(items[0], trip.destination), 'เปิด Google Maps', 'button secondary small');

  return '<section class="map-section" aria-labelledby="day-map-heading"><div class="map-heading"><div>' +
    '<h3 id="day-map-heading">แผนที่วันนี้</h3><p>' + points.length + ' จาก ' + items.length + ' จุดมีพิกัด' +
    (points.length > 1 ? ' · เส้นประแสดงลำดับแวะ' : '') + '</p></div><div class="map-routes">' +
    routesHtml + '</div></div>' +
    (points.length ? '<div id="day-map" class="day-map" role="region" aria-label="แผนที่กิจกรรมของวันนี้"></div>'
      : '<p class="map-empty">ใส่ลิงก์ Google Maps หรือเลือกพิกัดในกิจกรรมเพื่อเพิ่มหมุด</p>') +
    '</section>';
}

function expenseTotal(items) {
  const totals = sumExpenses(items);
  if (!totals.size) return '';
  return '<div class="totals"><span>ยอดรวม</span>' + [...totals].map(([currency, cents]) =>
    '<strong>' + money(cents, currency) + '</strong>').join('') + '</div>';
}

function tripContent(trip) {
  if (state.loading) return '<div class="panel empty" role="status">กำลังโหลดทริป…</div>';
  if (state.error) return '<div class="panel empty" role="alert">' + esc(state.error) +
    button('ลองใหม่', 'retry', 'button secondary') + '</div>';
  const section = kinds[state.view];
  const items = visibleItems();
  return `<div class="workspace-main">
    <section class="trip-hero">
      <div><h1>${esc(trip.title)}</h1>
      <p>${trip.destination ? esc(trip.destination) + ' · ' : ''}${esc(tripDates(trip))}</p></div>
      <div class="trip-hero-actions">
        ${!state.demo && ownsTrip(trip) ? button('ชวนเพื่อน', 'share-trip', 'button pale') : ''}
        ${button('แก้ไขทริป', 'edit-trip', 'button pale')}
      </div>
    </section>
    ${sections()}
    ${state.view === 'plan' ? dateTabs(trip) : ''}
    <section class="panel">
      <div class="panel-head"><div><h2>${state.view === 'plan' ? 'แผนวันที่ ' + dateLabel(state.day) : section.label}</h2>
      <p>${items.length} รายการ</p></div>
      ${button('＋ เพิ่ม' + section.singular, 'new-item', 'button primary')}</div>
      ${state.view === 'expense' ? expenseTotal(items) : ''}
      ${state.view === 'plan' && items.length ? dayMap(items, trip) : ''}
      ${items.length ? itemCards(items, trip) : '<div class="empty-state"><span aria-hidden="true">' + section.icon + '</span><p>' + section.empty + '</p></div>'}
    </section>
  </div>`;
}

function workspace() {
  const trip = activeTrip();
  return '<main id="main" class="wrap workspace">' +
    '<aside class="sidebar" aria-label="ทริปทั้งหมด"><div class="sidebar-head"><h2>ทริปของฉัน</h2>' +
    newTrip() + '</div><div class="trip-list">' + state.trips.map((entry) =>
      button('<strong>' + esc(entry.title) + '</strong><small>' + esc(tripDates(entry)) +
        (ownsTrip(entry) ? '' : ' · ทริปที่แชร์') + '</small>',
        'open-trip', 'trip-select' + (entry.id === state.tripId ? ' selected' : ''),
        'data-id="' + esc(entry.id) + '" aria-pressed="' + (entry.id === state.tripId) + '"')
    ).join('') + '</div></aside>' +
    (trip ? tripContent(trip) : '<section class="panel empty"><span aria-hidden="true" class="empty-icon">✧</span>' +
      (state.loading ? '<p role="status">กำลังโหลดทริป…</p>' :
        state.error ? '<p role="alert">' + esc(state.error) + '</p>' + button('ลองใหม่', 'retry', 'button secondary')
          : '<h1>วางแผนทริปแรก</h1><p>ตั้งชื่อทริปและเลือกวันเดินทางเพื่อเริ่มจัดแผน</p>' + newTrip()) +
    '</section>') + '</main>';
}

function render() {
  activeMap?.remove();
  activeMap = null;
  const position = app.querySelector('.day-tabs')?.scrollLeft;
  app.innerHTML = header() + (state.invite && !state.demo ? inviteLanding() :
    state.email || state.demo ? workspace() : landing()) +
    '<footer class="wrap footer"><span>TripMate</span></footer>';
  const tabs = app.querySelector('.day-tabs');
  if (position != null && tabs) tabs.scrollLeft = position;
  const map = app.querySelector('#day-map');
  if (map) activeMap = mountDayMap(map, numberedPoints(visibleItems()), activeTrip().destination);
  void resolveDayLinks();
}

function field(label, name, value = '', attributes = '') {
  return '<label>' + label + '<input name="' + name + '" value="' + esc(value) + '" ' + attributes + '></label>';
}

function currencyPicker(value) {
  return '<label>สกุลเงิน<select name="currency">' + currencies.map((currency) =>
    '<option' + (currency === value ? ' selected' : '') + '>' + currency + '</option>').join('') + '</select></label>';
}

function showModal(title, content, context) {
  modal = context;
  dialog.innerHTML = '<div class="modal-head"><h2 id="dialog-title">' + title +
    '</h2>' + button('×', 'close-dialog', 'icon-button', 'aria-label="ปิด"') + '</div>' + content;
  attachPickers(dialog.querySelector('form'));
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('input, select, form button')?.focus();
}

function form(content, submit, extra = '') {
  return '<form><div class="form-fields">' + content + '</div><p class="form-error" role="alert" hidden></p>' +
    '<div class="modal-actions">' + extra + '<button class="button primary" type="submit">' + submit + '</button></div></form>';
}

function authModal(mode, email = '') {
  const register = mode === 'register';
  const verify = mode === 'verify';
  const title = verify ? 'ยืนยันอีเมล' : register ? 'สมัครสมาชิก' : 'เข้าสู่ระบบ';
  const disabled = state.configured === false;
  const unavailable = '<p class="form-hint">' + errors.not_configured + '</p>' +
    button('ลองทริปตัวอย่าง', 'demo', 'button secondary');
  const emailField = field('อีเมล', 'email', email, 'type="email" autocomplete="email" maxlength="254" required');
  const password = field('รหัสผ่าน', 'password', '', register
    ? 'type="password" autocomplete="new-password" minlength="8" maxlength="72" required placeholder="อย่างน้อย 8 ตัวอักษร"'
    : 'type="password" autocomplete="current-password" maxlength="72" required');
  const code = field('รหัสจากอีเมล', 'code', '', 'inputmode="numeric" autocomplete="one-time-code" minlength="6" maxlength="10" pattern="[0-9]{6,10}" required');
  const switchAction = verify ? button('ส่งรหัสใหม่', 'resend', 'button quiet') :
    button(register ? 'มีบัญชีแล้ว' : 'สมัครสมาชิก', register ? 'login' : 'register', 'button quiet');
  showModal(title, disabled ? unavailable : form(
    (verify ? '<p class="form-hint">กรอกรหัสยืนยันที่ส่งไปยังอีเมลของคุณ</p>' : '') +
    emailField + (verify ? code : password), title, switchAction), { type: 'auth', mode });
}

function tripModal(trip) {
  const start = trip?.start_date || today();
  showModal(trip ? 'แก้ไขทริป' : 'สร้างทริปใหม่', form(
    field('ชื่อทริป', 'title', trip?.title, 'required maxlength="100" placeholder="เช่น ญี่ปุ่นกับเพื่อน"') +
    field('ปลายทาง', 'destination', trip?.destination, 'maxlength="120" placeholder="เช่น ฟูจิ · โตเกียว"') +
    '<div class="form-grid">' + pickerField('วันเริ่มเดินทาง', 'start_date', 'date', start) +
    pickerField('วันสิ้นสุด', 'end_date', 'date', trip?.end_date || start, { min: start }) + '</div>' +
    currencyPicker(trip?.currency || 'THB'), trip ? 'บันทึกทริป' : 'สร้างทริป',
    trip && ownsTrip(trip) ? button('ลบทริป', 'confirm-delete-trip', 'button destructive') : ''), { type: 'trip', trip });
}

function sharingModal(trip, sharing, inviteLink = '') {
  const expiry = sharing.invite_expires_at;
  const invite = expiry
    ? '<p class="form-hint">ใช้ได้ครั้งเดียว · หมดอายุ ' +
      esc(new Date(expiry).toLocaleDateString('th-TH', { dateStyle: 'medium' })) + '</p>' +
      (inviteLink ? '<div class="invite-copy">' + field('ลิงก์เชิญ', 'invite_link', inviteLink, 'readonly') +
        button('คัดลอกลิงก์', 'copy-invite', 'button secondary') + '</div>' : '') +
      button('ยกเลิกลิงก์เชิญ', 'revoke-invite', 'button small quiet')
    : button('สร้างลิงก์เชิญ', 'create-invite', 'button primary');
  const members = sharing.members.length
    ? '<ul class="share-members">' + sharing.members.map((member) =>
      '<li><span>' + esc(member.email || 'สมาชิกทริป') + '</span>' +
      button('เอาออก', 'remove-member', 'button small quiet',
        'data-id="' + esc(member.id) + '" aria-label="นำ ' + esc(member.email || 'สมาชิก') + ' ออกจากทริป"') + '</li>'
    ).join('') + '</ul>'
    : '<p class="form-hint">ยังไม่มีเพื่อนเข้าร่วม</p>';
  showModal('ชวนเพื่อนเข้าทริป', '<div class="form-fields sharing-controls">' +
    '<p class="form-hint">ส่งลิงก์ให้เพื่อนที่ต้องการให้ช่วยแก้ไขทริป ลิงก์ใช้ได้หนึ่งคนภายใน 7 วัน</p>' +
    '<div class="share-invite">' + invite + '</div><h3>คนที่เข้าร่วม</h3>' + members +
    '<p class="form-error" role="alert" hidden></p></div>', { type: 'sharing', trip, sharing, inviteLink });
}

async function changeSharing(action, memberId) {
  const { trip, sharing, inviteLink } = modal;
  const panel = dialog.querySelector('.sharing-controls');
  if (panel.getAttribute('aria-busy') === 'true') return;
  const buttons = [...dialog.querySelectorAll('button')];
  panel.setAttribute('aria-busy', 'true');
  buttons.forEach((control) => { control.disabled = true; });
  panel.querySelector('.form-error').hidden = true;
  try {
    const payload = { trip_id: trip.id };
    if (action === 'create-invite') {
      const result = await api('createInvite', payload);
      const link = new URL('/', location.origin);
      link.hash = 'invite=' + result.invite;
      sharingModal(trip, { ...sharing, invite_expires_at: result.expiresAt }, link.href);
    } else if (action === 'revoke-invite') {
      await api('revokeInvite', payload);
      sharingModal(trip, { ...sharing, invite_expires_at: null });
      notify('ยกเลิกลิงก์แล้ว');
    } else {
      await api('removeMember', { ...payload, member_id: memberId });
      sharingModal(trip, { ...sharing, members: sharing.members.filter((member) => member.id !== memberId) }, inviteLink);
      notify('นำสมาชิกออกแล้ว');
    }
  } finally {
    panel.removeAttribute('aria-busy');
    buttons.forEach((control) => { control.disabled = false; });
  }
}

function placeFields(item) {
  const position = item ? itemCoordinates(item) : null;
  const pair = position ? [position.latitude, position.longitude].join(', ') : '';
  return '<fieldset class="place-field"><legend>พิกัดบนแผนที่</legend><div class="place-search">' +
    field('ค้นหาสถานที่', 'place_query', '', 'maxlength="220" placeholder="เช่น Narita Airport, Japan"') +
    button('ค้นหา', 'search-place', 'button secondary') + '</div>' +
    '<div class="place-results"></div><p class="form-hint map-search-status" role="status"></p>' +
    field('ละติจูด, ลองจิจูด', 'coordinates', pair, 'maxlength="80" placeholder="35.772, 140.393"') +
    '<small>ค้นหาด้วยข้อมูล OpenStreetMap ผ่าน Photon</small></fieldset>';
}

async function findPlaces(element) {
  const itemForm = element.closest('form');
  const status = itemForm.querySelector('.map-search-status');
  const results = itemForm.querySelector('.place-results');
  const query = itemForm.elements.place_query.value.trim() ||
    [itemForm.elements.title.value.trim(), modal.trip.destination].filter(Boolean).join(', ');
  results.replaceChildren();
  if (query.length < 2) {
    status.textContent = 'ใส่ชื่อสถานที่เพื่อค้นหา';
    return;
  }
  element.disabled = true;
  status.textContent = 'กำลังค้นหาพิกัด…';
  try {
    const matches = await searchPlaces(query, AbortSignal.timeout(7500));
    if (!itemForm.isConnected || !dialog.open) return;
    status.textContent = matches.length ? 'เลือกจุดที่ต้องการ' : 'ไม่พบสถานที่ ลองเพิ่มชื่อเมืองหรือกรอกพิกัด';
    for (const match of matches) {
      const result = document.createElement('button');
      result.type = 'button';
      result.className = 'place-option';
      result.textContent = match.label;
      result.addEventListener('click', () => {
        itemForm.elements.coordinates.value = [match.latitude, match.longitude].join(', ');
        results.replaceChildren();
        status.textContent = 'เลือกแล้ว · ' + match.label;
        itemForm.elements.coordinates.focus();
      });
      results.append(result);
    }
  } catch {
    status.textContent = 'ค้นหาพิกัดไม่ได้ในขณะนี้ ลองใหม่หรือกรอกพิกัดเอง';
  } finally {
    element.disabled = false;
  }
}

async function positionFromGoogleLink(link) {
  const direct = linkCoordinates(link);
  const short = shortMapsLink(link);
  if (direct || !short) return direct;
  const cached = dayLinkPositions.get(short);
  if (cached) return cached;
  try {
    const { position } = await api('mapLocation', { link: short });
    return position;
  } catch {
    return null;
  }
}

async function resolveDayLinks() {
  if (loadingDayLinks || !activeTrip() || state.loading || state.error || state.view !== 'plan') return;
  const { tripId, day } = state;
  const links = [...new Set(visibleItems().filter((item) => !itemCoordinates(item))
    .map((item) => shortMapsLink(item.link)).filter((link) => link && !dayLinkPositions.has(link)))].slice(0, 3);
  if (!links.length) return;
  loadingDayLinks = true;
  const results = await Promise.all(links.map(async (link) => {
    const position = await positionFromGoogleLink(link);
    dayLinkPositions.set(link, position);
    return position;
  }));
  loadingDayLinks = false;
  if (results.some(Boolean) && state.tripId === tripId && state.day === day && state.view === 'plan') render();
  else void resolveDayLinks();
}

async function useGoogleMapLink(element) {
  const itemForm = element.closest('form');
  const link = itemForm.elements.link.value.trim();
  const status = itemForm.querySelector('.map-search-status');
  if (!isMapsLink(link)) {
    status.textContent = 'วางลิงก์ Google Maps ก่อนดึงพิกัด';
    return;
  }
  element.disabled = true;
  status.textContent = 'กำลังอ่านพิกัดจากลิงก์…';
  try {
    const location = await positionFromGoogleLink(link);
    if (!itemForm.isConnected || !dialog.open || itemForm.elements.link.value.trim() !== link) return;
    if (location) {
      itemForm.elements.coordinates.value = [location.latitude, location.longitude].join(', ');
      status.textContent = 'ดึงพิกัดแล้ว กดบันทึกเพื่อเพิ่มหมุด';
    } else {
      status.textContent = 'ลิงก์นี้ยังดึงพิกัดไม่ได้ ลองค้นหาชื่อสถานที่';
    }
  } finally {
    element.disabled = false;
  }
}

function itemModal(item, move = false) {
  const trip = activeTrip();
  if (!trip) return;
  const kind = move ? 'plan' : item?.kind ?? state.view;
  const expense = kind === 'expense';
  const plan = kind === 'plan';
  const date = item?.day || state.day || trip.start_date;
  const dayFields = plan || expense ? '<div class="form-grid">' +
    pickerField('วันที่', 'day', 'date', date, { min: trip.start_date, max: trip.end_date }) +
    (plan ? pickerField('เวลา', 'time', 'time', item?.time) : currencyPicker(item?.currency || trip.currency)) +
    '</div>' : '';
  const amountFields = expense ? '<div class="form-grid">' +
    field('จำนวนเงิน', 'amount', item ? String(item.amount_cents / 100) : '', 'inputmode="decimal" maxlength="12" required') +
    field('คนจ่าย', 'paid_by', item?.paid_by, 'maxlength="100" required') + '</div>' : '';
  const label = (move ? 'ใส่ในแผน' : item ? 'แก้ไข' : 'เพิ่ม') + (move ? '' : kinds[kind].singular);
  showModal(label, form(
    field('ชื่อ' + kinds[kind].singular, 'title', item?.title, 'maxlength="160" required') + dayFields + amountFields +
    (expense ? '' : '<div class="place-search">' +
      field('ลิงก์ Google Maps หรือเว็บไซต์', 'link', item?.link, 'type="url" maxlength="1000" placeholder="https://"') +
      button('ดึงพิกัด', 'map-link', 'button secondary') + '</div>' + placeFields(item)) +
    '<label>หมายเหตุ<textarea name="note" rows="3" maxlength="2000">' + esc(item?.note) + '</textarea></label>',
    move ? 'ย้ายเข้าแผน' : 'บันทึก', item && !move ? button('ลบรายการ', 'confirm-delete-item', 'button destructive') : ''),
    { type: 'item', trip, item, kind, move });
}

function confirmDelete(type, entry) {
  const isTrip = type === 'trip';
  showModal(isTrip ? 'ลบทริปนี้?' : 'ลบรายการนี้?', form(
    '<p class="form-hint">' + esc(entry.title) + (isTrip ? ' และรายการทั้งหมดในทริปจะถูกลบ' : ' จะถูกลบ') + '</p>',
    'ยืนยันการลบ', button('ยกเลิก', 'close-dialog', 'button quiet')),
    { type: 'delete', isTrip, entry });
}

function formError(message) {
  const element = dialog.querySelector('.form-error');
  if (!element) return notify(message);
  element.hidden = false;
  element.textContent = message;
}

async function saveTrip(context, values) {
  const { trip } = context;
  const patch = {
    title: values.title.trim(), destination: values.destination.trim(), currency: values.currency,
    start_date: values.start_date, end_date: values.end_date,
  };
  const days = dateRange(patch.start_date, patch.end_date);
  if (!patch.title) throw issue('กรุณาใส่ชื่อทริป');
  if (!days.length) throw issue('เลือกช่วงวันเดินทางตั้งแต่ 1 ถึง 366 วัน');
  if (state.demo && trip && state.items.some((item) => item.day && !days.includes(item.day))) {
    throw issue(errors.trip_dates_exclude_items);
  }
  context.requestId ??= crypto.randomUUID();
  const record = { ...patch, id: trip?.id ?? context.requestId };
  if (state.demo) {
    const trips = trip ? state.trips.map((entry) => entry.id === trip.id ? record : entry) : [record, ...state.trips];
    storeDemo({ ...demoData, trips });
  } else {
    const saved = await api(trip ? 'editTrip' : 'createTrip', record);
    state.trips = trip ? state.trips.map((entry) => entry.id === trip.id ? saved : entry) : [saved, ...state.trips];
  }
  dialog.close();
  await openTrip(record.id, trip ? state.day : null);
  notify(trip ? 'บันทึกทริปแล้ว' : 'สร้างทริปแล้ว');
}

async function saveItem(context, values) {
  const { trip, item, kind, move } = context;
  const expense = kind === 'expense';
  const link = safeLink(values.link?.trim());
  if (values.link?.trim() && !link) throw issue('กรุณาใช้ลิงก์ที่ขึ้นต้นด้วย https:// หรือ http://');
  const cents = expense ? amountInCents(values.amount) : null;
  if (expense && (!cents || !values.paid_by.trim())) throw issue('ใส่ยอดเงินมากกว่า 0 และระบุคนจ่าย');
  if (!values.title.trim()) throw issue('กรุณาใส่ชื่อรายการ');
  const coordinateInput = values.coordinates?.trim();
  const enteredLocation = coordinates(coordinateInput);
  if (coordinateInput && !enteredLocation) throw issue('กรอกพิกัดเป็นละติจูด, ลองจิจูด เช่น 35.772, 140.393');
  const location = expense ? null : enteredLocation || await positionFromGoogleLink(link);
  context.requestId ??= crypto.randomUUID();
  const record = {
    id: item?.id ?? context.requestId, trip_id: trip.id, kind, title: values.title.trim(),
    day: values.day || null, time: values.time || null, note: values.note.trim(), link,
    latitude: location?.latitude ?? null, longitude: location?.longitude ?? null,
    amount_cents: cents, currency: expense ? values.currency : null, paid_by: values.paid_by?.trim() || '',
  };
  if (state.demo) {
    const items = item ? demoData.items.map((entry) => entry.id === item.id ? record : entry) : [...demoData.items, record];
    storeDemo({ ...demoData, items });
  } else {
    const saved = await api(item ? 'editItem' : 'createItem', record);
    state.items = item ? state.items.map((entry) => entry.id === item.id ? saved : entry) : [...state.items, saved];
  }
  if (move) {
    state.view = 'plan';
    state.day = record.day;
    syncUrl();
  }
  dialog.close();
  render();
  if (move) notify('ย้ายรายการเข้าแผนแล้ว');
  else notify(isMapsLink(link) && !location ? 'บันทึกแล้ว · ยังดึงพิกัดจากลิงก์ไม่ได้' : 'บันทึกรายการแล้ว');
}

async function remove(context) {
  const { isTrip, entry } = context;
  if (state.demo) {
    const trips = isTrip ? demoData.trips.filter((trip) => trip.id !== entry.id) : demoData.trips;
    const items = demoData.items.filter((item) => (isTrip ? item.trip_id : item.id) !== entry.id);
    storeDemo({ trips, items });
  } else {
    await api(isTrip ? 'deleteTrip' : 'deleteItem', { id: entry.id });
    if (isTrip) state.trips = state.trips.filter((trip) => trip.id !== entry.id);
    else state.items = state.items.filter((item) => item.id !== entry.id);
  }
  dialog.close();
  if (isTrip) await loadTrips();
  else render();
  notify(isTrip ? 'ลบทริปแล้ว' : 'ลบรายการแล้ว');
}

dialog.addEventListener('input', (event) => {
  if (event.target.name !== 'start_date') return;
  setDateMinimum(event.target.form.elements.end_date, event.target.value);
});

dialog.addEventListener('cancel', (event) => {
  if (dialog.querySelector('[aria-busy="true"]')) event.preventDefault();
});

dialog.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formElement = event.target;
  if (formElement.getAttribute('aria-busy') === 'true') return;
  const context = modal;
  const values = Object.fromEntries(new FormData(formElement));
  const controls = [...formElement.querySelectorAll('button'), dialog.querySelector('.icon-button')];
  controls.forEach((control) => { control.disabled = true; });
  formElement.setAttribute('aria-busy', 'true');
  formElement.querySelector('.form-error').hidden = true;
  try {
    if (context.type === 'auth') {
      const result = await api(context.mode, values);
      if (result.pending) authModal('verify', values.email);
      else {
        state.email = result.email;
        state.userId = result.userId;
        state.demo = false;
        state.tripId = null;
        state.day = null;
        dialog.close();
        await loadTrips();
      }
    } else if (context.type === 'trip') await saveTrip(context, values);
    else if (context.type === 'item') await saveItem(context, values);
    else if (context.type === 'delete') await remove(context);
  } catch (error) {
    if (dialog.open) formError(error.message);
    else notify(error.message);
  } finally {
    formElement.removeAttribute('aria-busy');
    controls.forEach((control) => { control.disabled = false; });
  }
});

async function handleAction(action, id, element) {
  switch (action) {
    case 'login': case 'register':
      authModal(action);
      break;
    case 'resend': {
      element.disabled = true;
      try {
        await api('resend', { email: dialog.querySelector('[name="email"]').value });
        notify('ส่งรหัสยืนยันแล้ว');
      } finally { element.disabled = false; }
      break;
    }
    case 'demo':
      dialog.close();
      state.demo = true;
      await loadTrips();
      break;
    case 'exit-demo':
      ++detailRequest;
      state.demo = false;
      state.tripId = null;
      state.day = null;
      state.trips = [];
      state.items = [];
      state.loading = false;
      syncUrl();
      render();
      if (state.email) await loadTrips();
      break;
    case 'logout':
      element.disabled = true;
      try { await api('logout', {}); }
      finally {
        ++detailRequest;
        state.email = null;
        state.userId = null;
        state.trips = [];
        state.items = [];
        state.tripId = null;
        state.day = null;
        state.loading = false;
        syncUrl();
        render();
      }
      break;
    case 'retry':
      await loadTrips();
      break;
    case 'new-trip':
      tripModal();
      break;
    case 'edit-trip':
      if (activeTrip()) tripModal(activeTrip());
      break;
    case 'share-trip': {
      const trip = activeTrip();
      if (!trip || state.demo || !ownsTrip(trip)) break;
      element.disabled = true;
      try {
        const sharing = await api('sharing', undefined, trip.id);
        if (state.email && state.tripId === trip.id) sharingModal(trip, sharing);
      } finally { element.disabled = false; }
      break;
    }
    case 'create-invite': case 'revoke-invite': case 'remove-member':
      if (modal?.type === 'sharing') await changeSharing(action, id);
      break;
    case 'copy-invite': {
      const input = dialog.querySelector('[name="invite_link"]');
      try {
        await navigator.clipboard.writeText(input.value);
        notify('คัดลอกลิงก์แล้ว');
      } catch {
        input.focus();
        input.select();
        formError('กดคัดลอกจากช่องลิงก์เพื่อส่งให้เพื่อน');
      }
      break;
    }
    case 'accept-invite':
      if (!state.invite || !state.email) break;
      element.disabled = true;
      try {
        const { tripId } = await api('acceptInvite', { invite: state.invite });
        state.invite = null;
        state.inviteError = '';
        state.tripId = tripId;
        state.day = null;
        syncUrl();
        await loadTrips();
        notify('เข้าร่วมทริปแล้ว');
      } catch (error) {
        state.inviteError = error.message;
        render();
      } finally { element.disabled = false; }
      break;
    case 'dismiss-invite':
      state.invite = null;
      state.inviteError = '';
      syncUrl();
      render();
      break;
    case 'open-trip':
      await openTrip(id);
      break;
    case 'choose-day':
      state.day = id;
      syncUrl();
      render();
      app.querySelector('.day-tab.selected')?.focus({ preventScroll: true });
      break;
    case 'choose-section':
      state.view = id;
      render();
      app.querySelector('.section.selected')?.focus({ preventScroll: true });
      break;
    case 'map-link':
      await useGoogleMapLink(element);
      break;
    case 'search-place':
      await findPlaces(element);
      break;
    case 'copy-tiktok': {
      const input = dialog.querySelector('[name="tiktok_keyword"]');
      const feedback = dialog.querySelector('[role="status"]');
      try {
        await navigator.clipboard.writeText(input.value);
        feedback.textContent = 'คัดลอกแล้ว เปิดแอปแล้ววางในช่องค้นหาได้เลย';
      } catch {
        input.focus();
        input.select();
        feedback.textContent = 'กดค้างที่คำค้นเพื่อคัดลอก';
      }
      break;
    }
    case 'open-tiktok':
      if (modal?.type === 'tiktok') openTikTokApp(modal);
      break;
    case 'new-item':
      itemModal();
      break;
    case 'edit-item': case 'move-item':
      if (currentItem(id)) itemModal(currentItem(id), action === 'move-item');
      break;
    case 'confirm-delete-trip':
      if (modal?.trip && ownsTrip(modal.trip)) confirmDelete('trip', modal.trip);
      break;
    case 'confirm-delete-item':
      confirmDelete('item', modal.item);
      break;
    case 'close-dialog':
      dialog.close();
      break;
  }
}

document.addEventListener('click', (event) => {
  const tiktok = event.target.closest('a.tiktok-search-link');
  if (tiktok) {
    showMobileTikTok(event, tiktok);
    return;
  }
  const element = event.target.closest('[data-action]');
  if (!element) return;
  handleAction(element.dataset.action, element.dataset.id, element).catch((error) => {
    if (dialog.open) formError(error.message);
    else notify(error.message);
  });
});

async function boot() {
  render();
  if (state.demo) return loadTrips();
  try {
    const result = await api('session');
    state.configured = result.configured;
    state.email = result.email;
    state.userId = result.userId;
    if (state.email || state.demo) return loadTrips();
  } catch (error) {
    notify(error.message);
  }
  state.loading = false;
  render();
}

void boot();
