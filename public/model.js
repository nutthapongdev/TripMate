export const kinds = {
  plan: { label: 'แผนรายวัน', icon: '↗', singular: 'กิจกรรม', empty: 'วันนี้ยังไม่มีแผน' },
  wish: { label: 'อยากไป', icon: '♡', singular: 'สถานที่', empty: 'ยังไม่มีสถานที่ที่อยากไป' },
  food: { label: 'ร้านอาหาร', icon: '🍽', singular: 'ร้านอาหาร', empty: 'ยังไม่มีร้านอาหาร' },
  expense: { label: 'รายจ่ายทริป', icon: '฿', singular: 'รายจ่าย', empty: 'ยังไม่มีรายจ่าย' },
};

export const currencies = ['THB', 'JPY', 'USD', 'EUR', 'KRW', 'SGD', 'TWD', 'HKD', 'CNY', 'GBP', 'AUD', 'VND', 'MYR', 'IDR'];

const dayMs = 86_400_000;
const utc = (date) => new Date(date + 'T00:00:00Z');
const thai = (options) => new Intl.DateTimeFormat('th-TH', {
  ...options, calendar: 'gregory', timeZone: 'UTC',
});
const shortDate = thai({ day: 'numeric', month: 'short' });
const fullDate = thai({ day: 'numeric', month: 'long', year: 'numeric' });
const weekday = thai({ weekday: 'short' });
const number = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });

export function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function dateRange(start, end) {
  const first = utc(start).getTime();
  const last = utc(end).getTime();
  const length = (last - first) / dayMs + 1;
  if (!Number.isInteger(length) || length < 1 || length > 366) return [];
  return Array.from({ length }, (_, index) =>
    new Date(first + index * dayMs).toISOString().slice(0, 10));
}

export function dateLabel(date) { return shortDate.format(utc(date)); }
export function dayLabel(date) { return weekday.format(utc(date)); }
export function tripDates(trip) {
  return trip.start_date === trip.end_date
    ? fullDate.format(utc(trip.end_date))
    : shortDate.format(utc(trip.start_date)) + ' – ' + fullDate.format(utc(trip.end_date));
}

export function safeLink(raw) {
  if (!raw) return '';
  try {
    const link = new URL(raw);
    return ['https:', 'http:'].includes(link.protocol) && !link.username && !link.password ? link.href : '';
  } catch { return ''; }
}

export function amountInCents(raw) {
  const value = String(raw).trim();
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function sumExpenses(items) {
  const totals = new Map();
  for (const item of items) {
    if (item.kind !== 'expense') continue;
    totals.set(item.currency, (totals.get(item.currency) || 0) + Number(item.amount_cents));
  }
  return totals;
}

export function money(cents, currency) {
  return number.format(cents / 100) + ' ' + currency;
}

export const sample = {
  trips: [{
    id: 'a1000000-0000-4000-8000-000000000001', title: 'ญี่ปุ่นกับเพื่อน',
    destination: 'ฟูจิ · โตเกียว', start_date: '2026-12-10', end_date: '2026-12-14', currency: 'JPY',
  }],
  items: [
    { kind: 'plan', title: 'เดินเล่นริมทะเลสาบคาวากุจิโกะ', day: '2026-12-10', time: '09:30', latitude: 35.5187, longitude: 138.7584, note: 'ถ้าฟ้าเปิด แวะถ่ายรูปฟูจิริมทะเลสาบ', link: 'https://www.google.com/maps/search/?api=1&query=Lake+Kawaguchi' },
    { kind: 'plan', title: 'Gotemba Premium Outlets', day: '2026-12-10', time: '13:00', latitude: 35.3073, longitude: 138.9637 },
    { kind: 'plan', title: 'เดินเล่นอาซากุสะ', day: '2026-12-11', time: '10:00' },
    { kind: 'wish', title: 'สวนโออิชิ', note: 'จุดชมวิวฟูจิ', link: 'https://www.google.com/maps/search/?api=1&query=Oishi+Park' },
    { kind: 'food', title: 'โฮโตะ ฟูโดะ', note: 'ลองเส้นโฮโตะร้อน ๆ', link: 'https://www.google.com/maps/search/?api=1&query=Hoto+Fudo' },
    { kind: 'expense', title: 'ค่ารถไฟ', day: '2026-12-10', amount_cents: 180000, currency: 'JPY', paid_by: 'เมย์' },
  ].map((item, index) => ({
    day: null, time: null, note: '', link: '', paid_by: '', amount_cents: null, currency: null,
    id: 'b1000000-0000-4000-8000-00000000000' + (index + 1),
    trip_id: 'a1000000-0000-4000-8000-000000000001',
    ...item,
  })),
};
