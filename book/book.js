/* Team booking page. The work happens in apps-script/Code.gs, which checks the PIN on every request. */
(function () {
'use strict';
var API = 'https://script.google.com/macros/s/AKfycbyM3xw4vQdhCUsYRwZOnNj7dchQ5IE2OYRRv4oTmB-LCFnkfWR_dUGPVKXSqfKicBVthQ/exec';
var UK = 'Europe/London';
var COMMON = {};
var PIN_KEY = 'healora-team-pin'; // kept only until this tab is closed
var $ = function (id) { return document.getElementById(id); };
var form = $('book-form');
var pin = '';
try { pin = sessionStorage.getItem(PIN_KEY) || ''; } catch (e) {}

function savePin(value) {
  pin = value;
  try { if (value) sessionStorage.setItem(PIN_KEY, value); else sessionStorage.removeItem(PIN_KEY); } catch (e) {}
}

async function call(action, input) {
  var result;
  try {
    // A plain-text body avoids a CORS preflight, which Apps Script cannot answer.
    var response = await fetch(API, { method: 'POST', credentials: 'omit', body: JSON.stringify({ pin: pin, action: action, input: input }) });
    result = await response.json();
  } catch (e) {
    return { ok: false, error: 'No answer from the booking system. Check the list of upcoming meetings before trying again.' };
  }
  if (result.locked) lock(result.error);
  return result;
}

function lock(reason) {
  savePin('');
  $('booking').hidden = true;
  $('unlock').hidden = false;
  $('unlock-message').textContent = reason || '';
  $('unlock-message').hidden = !reason;
  $('list').replaceChildren();
}

function show(text, bad) {
  $('message').textContent = text;
  $('message').className = 'book-message full' + (bad ? ' bad' : '');
  $('message').hidden = !text;
}

function zoneLabel(zone) {
  return COMMON[zone] || zone.split('/').pop().replace(/_/g, ' ') + ' time';
}

function fillZones() {
  var all = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
  var group = function (title, zones, label) {
    var node = document.createElement('optgroup');
    node.label = title;
    zones.forEach(function (zone) { node.append(new Option(label(zone), zone)); });
    if (zones.length) $('zone').append(node);
  };
  group('Common', Object.keys(COMMON), zoneLabel);
  group('All time zones', all.filter(function (zone) { return !COMMON[zone]; }), function (zone) { return zone.replace(/_/g, ' '); });
}

/** The clock time in a zone, held in the UTC fields of a Date. */
function wallTime(date, zone) {
  var parts = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'
  }).formatToParts(date).forEach(function (part) { parts[part.type] = part.value; });
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute));
}

/** The real moment at which a zone's clock shows this time. */
function moment(wall, zone) {
  var guess = new Date(2 * wall - wallTime(wall, zone));
  return new Date(+guess + (wall - wallTime(guess, zone)));
}

function describe() {
  var zone = $('zone').value;
  var today = wallTime(new Date(), zone).toISOString().slice(0, 10);
  // Setting min clears a half-typed date, so only do it when it changes.
  if (form.elements.date.min !== today) form.elements.date.min = today;
  var date = form.elements.date.value, time = form.elements.time.value;
  $('when').hidden = !(date && time);
  if (!date || !time) return;
  var start = new Date(date + 'T' + time + ':00Z');
  var clock = function (d) { return d.toISOString().slice(11, 16); };
  var day = function (d, style) { return d.toLocaleDateString('en-GB', Object.assign({ day: 'numeric', timeZone: 'UTC' }, style)); };
  $('when').textContent = day(start, { weekday: 'long', month: 'long', year: 'numeric' }) +
    ', ' + clock(start) + ' to ' + clock(new Date(start.getTime() + 45 * 60000)) + ' ' + zoneLabel(zone);
  if (zone !== UK) {
    var uk = wallTime(moment(start, zone), UK);
    $('when').textContent += ' (' + day(uk, { weekday: 'short', month: 'short' }) + ', ' + clock(uk) + ' UK time)';
  }
}

function element(tag, text, className) {
  var node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function meetingItem(meeting) {
  var item = element('li');
  item.append(element('strong', meeting.day + ', ' + meeting.time), element('p', meeting.name), element('p', meeting.email));
  if (meeting.ukTime) item.children[0].after(element('p', meeting.ukTime));
  var actions = element('div', '', 'book-actions');
  var join = element('a', 'Join Meet', 'btn ghost small');
  join.href = meeting.link;
  join.target = '_blank';
  join.rel = 'noopener';
  var cancel = element('button', 'Cancel meeting', 'btn ghost small');
  var confirm = element('button', 'Cancel and email client', 'btn small book-danger');
  var keep = element('button', 'Keep it', 'btn ghost small');
  [cancel, confirm, keep].forEach(function (button) { button.type = 'button'; });
  confirm.hidden = keep.hidden = true;
  var ask = function (asking) {
    cancel.hidden = join.hidden = asking;
    confirm.hidden = keep.hidden = !asking;
    (asking ? keep : cancel).focus();
  };
  cancel.onclick = function () { ask(true); };
  keep.onclick = function () { ask(false); };
  confirm.onclick = async function () {
    confirm.disabled = keep.disabled = true;
    confirm.textContent = 'Cancelling…';
    var result = await call('cancel', meeting.id);
    show(result.ok ? 'Meeting cancelled. ' + meeting.email + ' has been emailed.' : result.error, !result.ok);
    $('message').scrollIntoView({ block: 'center' });
    load();
  };
  actions.append(join, cancel, confirm, keep);
  item.append(actions);
  return item;
}

async function load() {
  $('refresh').disabled = true;
  var result = await call('list');
  $('refresh').disabled = false;
  if (result.locked) return result;
  $('list').replaceChildren.apply($('list'), result.ok ? result.meetings.map(meetingItem) : []);
  $('empty').hidden = result.ok && result.meetings.length > 0;
  $('empty').textContent = result.ok ? 'No meetings booked yet.' : result.error;
  return result;
}

form.addEventListener('input', function () { show(''); describe(); });
form.addEventListener('submit', async function (event) {
  event.preventDefault();
  if (!form.reportValidity()) return;
  show('');
  $('submit').disabled = true;
  $('submit').textContent = 'Booking…';
  var result = await call('book', Object.fromEntries(new FormData(form)));
  $('submit').disabled = false;
  $('submit').textContent = 'Book and email the link';
  if (result.ok) {
    show('Booked for ' + result.booking.day + ', ' + result.booking.time + '. The link was emailed to ' + result.booking.email + '.');
    form.reset();
    describe();
  } else {
    show(result.error, true);
  }
  load();
});
$('refresh').addEventListener('click', load);
$('lock').addEventListener('click', function () { lock(''); $('pin').focus(); });

/** Checks the PIN by asking for the meetings, then shows the booking form. */
async function unlock() {
  var button = $('unlock').querySelector('button');
  button.disabled = true;
  button.textContent = 'Checking…';
  var result = await load();
  button.disabled = false;
  button.textContent = 'Continue';
  if (result.locked) return;
  if (!result.ok) {
    $('unlock-message').textContent = result.error;
    $('unlock-message').hidden = false;
    return;
  }
  COMMON = result.zones;
  if (!$('zone').options.length) fillZones();
  describe();
  $('pin').value = '';
  $('unlock-message').hidden = true;
  $('unlock').hidden = true;
  $('booking').hidden = false;
}

$('unlock').addEventListener('submit', function (event) {
  event.preventDefault();
  savePin($('pin').value.trim());
  unlock();
});
if (pin) unlock();
})();
