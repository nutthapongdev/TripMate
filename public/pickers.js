import { today } from './model.js';

const dateFormat = new Intl.DateTimeFormat('th-TH', {
  day: 'numeric', month: 'short', year: 'numeric', calendar: 'gregory', timeZone: 'UTC',
});
const monthFormat = new Intl.DateTimeFormat('th-TH', {
  month: 'long', year: 'numeric', calendar: 'gregory', timeZone: 'UTC',
});
const weekdays = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const quickTimes = ['08:00', '09:00', '12:00', '15:00', '18:00', '21:00'];
const utc = (value) => new Date(value + 'T00:00:00Z');
const iso = (date) => date.toISOString().slice(0, 10);
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') &&
  !Number.isNaN(utc(value).getTime()) && iso(utc(value)) === value;
const allowed = (date, min, max) => (!min || date >= min) && (!max || date <= max);
const clamp = (date, min, max) => min && date < min ? min : max && date > max ? max : date;

function shiftDays(value, amount) {
  const date = utc(value);
  date.setUTCDate(date.getUTCDate() + amount);
  return iso(date);
}

export function shiftMonth(value, amount) {
  const date = utc(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + amount + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return iso(date);
}

export function calendarDays(month) {
  const first = month.slice(0, 7) + '-01';
  const offset = utc(first).getUTCDay();
  return Array.from({ length: 42 }, (_, index) => shiftDays(first, index - offset));
}

export function formatTime(hour, minute) {
  const digits = /^\d{1,2}$/;
  if (!digits.test(hour) || !digits.test(minute) || Number(hour) > 23 || Number(minute) > 59) return '';
  return [hour, minute].map((part) => String(part).padStart(2, '0')).join(':');
}

function storedTime(raw) {
  const parts = /^(\d\d):(\d\d)(?::\d\d(?:\.\d+)?)?$/.exec(raw ?? '');
  return parts ? formatTime(parts[1], parts[2]) : '';
}

function displayValue(type, value) {
  return type === 'date' ? (validDate(value) ? dateFormat.format(utc(value)) : 'เลือกวันที่')
    : (value ? value + ' น.' : 'เลือกเวลา');
}

export function pickerField(label, name, type, raw, { min = '', max = '' } = {}) {
  const value = type === 'date' ? (validDate(raw) ? raw : today()) : storedTime(raw);
  return '<div class="picker-field" data-picker="' + type + '" data-min="' + (validDate(min) ? min : '') +
    '" data-max="' + (validDate(max) ? max : '') + '"><span id="' + name + '-label" class="picker-label">' +
    label + '</span><input type="hidden" name="' + name + '" value="' + value + '">' +
    '<button type="button" class="picker-trigger" aria-expanded="false" aria-controls="tripmate-picker-panel" ' +
    'aria-labelledby="' + name + '-label ' + name + '-value"><span class="picker-value" id="' + name +
    '-value">' + displayValue(type, value) + '</span><span class="picker-symbol ' + type +
    '" aria-hidden="true"></span></button></div>';
}

function writeValue(field, value) {
  const input = field.querySelector('input');
  input.value = value;
  field.querySelector('.picker-value').textContent = displayValue(field.dataset.picker, value);
  return input;
}

export function setDateMinimum(input, min) {
  const field = input?.closest('[data-picker="date"]');
  if (!field || !validDate(min)) return;
  field.dataset.min = min;
  if (input.value < min) writeValue(field, min);
}

function calendarHtml(focus, selected, min, max) {
  const month = focus.slice(0, 7);
  const dates = calendarDays(month);
  const current = today();
  const previousEnd = shiftDays(month + '-01', -1);
  const nextStart = shiftMonth(month + '-01', 1);
  const rows = Array.from({ length: 6 }, (_, index) =>
    '<tr>' + dates.slice(index * 7, (index + 1) * 7).map((day) =>
      '<td><button type="button" data-day="' + day + '" class="calendar-day' +
      (day.startsWith(month) ? '' : ' outside') + '" aria-label="' + dateFormat.format(utc(day)) +
      '" aria-pressed="' + (day === selected) + '"' + (day === current ? ' aria-current="date"' : '') +
      (day === focus ? ' tabindex="0"' : ' tabindex="-1"') +
      (allowed(day, min, max) ? '' : ' disabled') + '>' + Number(day.slice(-2)) + '</button></td>'
    ).join('') + '</tr>').join('');
  return '<div class="picker-heading"><strong aria-live="polite">' + monthFormat.format(utc(focus)) +
    '</strong><div class="calendar-nav">' +
    '<button type="button" data-month="-1" aria-label="เดือนก่อนหน้า"' + (min && previousEnd < min ? ' disabled' : '') + '>‹</button>' +
    '<button type="button" data-month="1" aria-label="เดือนถัดไป"' + (max && nextStart > max ? ' disabled' : '') + '>›</button>' +
    '</div></div><table class="calendar-table"><thead><tr>' +
    weekdays.map((day) => '<th scope="col">' + day + '</th>').join('') +
    '</tr></thead><tbody>' + rows + '</tbody></table>' +
    (allowed(current, min, max) ? '<div class="picker-footer"><button type="button" data-day="' + current +
      '" class="button quiet small">วันนี้</button></div>' : '');
}

function timeHtml(value) {
  const [hour, minute] = (value || '09:00').split(':');
  return '<div class="picker-heading"><strong>เลือกเวลา</strong><span>24 ชั่วโมง</span></div>' +
    '<div class="clock-fields"><label>ชั่วโมง<input data-clock="hour" inputmode="numeric" maxlength="2" value="' +
    hour + '"></label><span aria-hidden="true">:</span><label>นาที<input data-clock="minute" inputmode="numeric" maxlength="2" value="' +
    minute + '"></label></div><div class="clock-presets">' +
    quickTimes.map((time) => '<button type="button" data-time="' + time + '" aria-pressed="' + (time === value) + '">' + time + '</button>').join('') +
    '</div><p class="clock-note" role="status" hidden></p><div class="picker-footer clock-footer">' +
    '<button type="button" class="button quiet small" data-time="">ล้างเวลา</button>' +
    '<button type="button" class="button primary small" data-apply-time>ใช้เวลานี้</button></div>';
}

export function attachPickers(form) {
  if (!form?.querySelector('.picker-field')) return;
  let active;
  const panel = document.createElement('div');
  panel.className = 'picker-panel';
  panel.id = 'tripmate-picker-panel';
  panel.tabIndex = -1;
  panel.setAttribute('role', 'group');
  let focusDate;

  function close(restore) {
    if (!active) return;
    const trigger = active.querySelector('.picker-trigger');
    trigger.setAttribute('aria-expanded', 'false');
    panel.remove();
    active = null;
    if (restore) trigger.focus();
  }

  function renderCalendar() {
    const { min, max } = active.dataset;
    panel.innerHTML = calendarHtml(focusDate, active.querySelector('input').value, min, max);
    panel.querySelector('.calendar-day[tabindex="0"]')?.focus({ preventScroll: true });
  }

  function open(field) {
    if (active === field) return close(true);
    close(false);
    active = field;
    const type = field.dataset.picker;
    const value = field.querySelector('input').value;
    const trigger = field.querySelector('.picker-trigger');
    trigger.setAttribute('aria-expanded', 'true');
    panel.dataset.kind = type;
    panel.setAttribute('aria-label', type === 'date' ? 'ปฏิทินเลือกวันที่' : 'ตัวเลือกเวลา');
    (field.closest('.form-grid') || field).after(panel);
    if (type === 'date') {
      focusDate = clamp(value || today(), field.dataset.min, field.dataset.max);
      renderCalendar();
    } else {
      panel.innerHTML = timeHtml(value);
      panel.focus({ preventScroll: true });
    }
    panel.scrollIntoView({ block: 'nearest' });
  }

  function accept(value) {
    const input = writeValue(active, value);
    close(true);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function applyTime() {
    const value = formatTime(panel.querySelector('[data-clock="hour"]').value.trim(),
      panel.querySelector('[data-clock="minute"]').value.trim());
    if (value) return accept(value);
    const hint = panel.querySelector('.clock-note');
    hint.textContent = 'กรอกชั่วโมง 0–23 และนาที 0–59';
    hint.hidden = false;
  }

  form.addEventListener('click', (event) => {
    const trigger = event.target.closest('.picker-trigger');
    if (trigger) return open(trigger.closest('.picker-field'));
    if (!active) return;
    if (!panel.contains(event.target)) return close(false);
    const action = event.target.closest('button');
    if (!action) return;
    if (action.hasAttribute('data-day')) return accept(action.dataset.day);
    if (action.hasAttribute('data-time')) return accept(action.dataset.time);
    if (action.hasAttribute('data-apply-time')) return applyTime();
    if (action.hasAttribute('data-month')) {
      const { min, max } = active.dataset;
      focusDate = clamp(shiftMonth(focusDate, Number(action.dataset.month)), min, max);
      renderCalendar();
      const replacement = panel.querySelector('[data-month="' + action.dataset.month + '"]:not(:disabled)');
      replacement?.focus({ preventScroll: true });
    }
  });

  form.addEventListener('keydown', (event) => {
    if (!active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      return close(true);
    }
    if (event.key === 'Enter' && event.target.matches('[data-clock]')) {
      event.preventDefault();
      return applyTime();
    }
    if (!event.target.matches('.calendar-day')) return;
    const movement = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (movement === undefined) return;
    event.preventDefault();
    focusDate = clamp(shiftDays(event.target.dataset.day, movement), active.dataset.min, active.dataset.max);
    renderCalendar();
  });
}
