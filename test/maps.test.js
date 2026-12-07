import test from 'node:test';
import assert from 'node:assert/strict';
import { coordinates, dayRoutes, numberedPoints, placeMapLink } from '../public/maps.js';

test('maps positioned stops and preserves itinerary numbers across missing pins', () => {
  const first = { title: 'Airport', latitude: 35.772, longitude: 140.3929 };
  const second = { title: 'Lunch' };
  const third = { title: 'Park', link: 'https://www.google.com/maps/search/?api=1&query=35.51%2C138.76' };
  assert.deepEqual(numberedPoints([first, second, third]).map(({ number, position }) => [number, position]), [
    [1, { latitude: 35.772, longitude: 140.3929 }],
    [3, { latitude: 35.51, longitude: 138.76 }],
  ]);
  assert.deepEqual(coordinates('0, 0'), { latitude: 0, longitude: 0 });
  for (const invalid of ['91, 1', '1, -181', 'NaN, 0', '0, Infinity', '0,', '0, 1, 2']) {
    assert.equal(coordinates(invalid), null);
  }
});

test('preserves explicit Maps links and safely searches Google Maps for places without pins', () => {
  assert.equal(placeMapLink({ link: 'https://maps.app.goo.gl/Example' }), 'https://maps.app.goo.gl/Example');
  const map = new URL(placeMapLink({
    title: 'สวนโออิชิ', link: 'https://maps.app.goo.gl.example.org/place',
  }, 'Japan'));
  assert.equal(map.hostname, 'www.google.com');
  assert.equal(map.searchParams.get('query'), 'สวนโออิชิ, Japan');
});

test('splits directions into linked segments with up to three stops between endpoints', () => {
  const places = Array.from({ length: 10 }, (_, i) => ({ title: 'Stop ' + (i + 1) }));
  const routes = dayRoutes(places, 'Japan');
  assert.deepEqual(routes.map(({ first, last }) => [first, last]), [[1, 5], [5, 9], [9, 10]]);
  const [first, second] = routes.map(({ url }) => new URL(url).searchParams);
  assert.equal(first.get('waypoints'), 'Stop 2, Japan|Stop 3, Japan|Stop 4, Japan');
  assert.equal(first.get('destination'), second.get('origin'));
});

test('keeps encoded directions URLs within the Google Maps limit for long multilingual names', () => {
  const longPlaces = Array.from({ length: 7 }, (_, index) => ({ title: String(index + 1) + '😀'.repeat(150) }));
  const segments = dayRoutes(longPlaces, '日本');
  assert.ok(segments.every(({ url }) => url.length <= 2048));
  assert.equal(segments.at(-1).last, longPlaces.length);
});
