/**
 * HealOra meeting booker.
 * The server behind https://www.healora.org/book/. After a phone call the team
 * enters the client's details and the agreed time. This adds a 45-minute event
 * with a Google Meet link to the HealOra calendar and emails the link to the
 * client from the HealOra Gmail.
 *
 * The web app is reachable by anyone, so every request must carry the team PIN,
 * kept in Project Settings > Script Properties as TEAM_PIN. All functions except
 * doGet and doPost end in "_", which stops a web page from calling them directly.
 */
const CONFIG = {
  account: 'healora98@gmail.com', // refuses to run from any other account
  timeZone: 'Europe/London', // used unless another zone is chosen for the client
  minutes: 45,
  phone: '+44 7445 750757',
  website: 'https://www.healora.org/',
  pinLength: 8, // shortest PIN accepted
  wrongPins: 10, // wrong PINs allowed before everyone waits
  lockMinutes: 15,
  legal: 'Healora Ltd is registered in England and Wales. Company number 16291991. ' +
    'Registered office: 27 Russell Street, Bolton, England, BL1 4BE.'
};
const CALENDAR_ID = 'primary';
/** Listed first on the page. Every other time zone is listed after these. */
const COMMON_ZONES = {
  'Europe/London': 'UK time',
  'America/New_York': 'US Eastern time',
  'America/Chicago': 'US Central time',
  'America/Denver': 'US Mountain time',
  'America/Los_Angeles': 'US Pacific time',
  'Europe/Paris': 'Central European time',
  'Asia/Dubai': 'UAE time',
  'Asia/Karachi': 'Pakistan time'
};

function doGet() {
  return ContentService.createTextOutput('HealOra meeting booker. Open https://www.healora.org/book/');
}

/** Body: {pin, action: 'list' | 'book' | 'cancel', input}. Always answers with JSON. */
function doPost(e) {
  let result;
  try {
    const request = JSON.parse(e.postData.contents);
    result = checkPin_(request.pin) || run_(request.action, request.input);
  } catch (error) {
    console.error(error);
    result = fail_('That request could not be read.');
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function run_(action, input) {
  if (action === 'list') return listMeetings_();
  if (action === 'book') return bookMeeting_(input);
  if (action === 'cancel') return cancelMeeting_(input);
  return fail_('Unknown action.');
}

/** Returns nothing when the PIN is right, otherwise the answer to send back. */
function checkPin_(pin) {
  const refuse = function (message) { return { ok: false, locked: true, error: message }; };
  const store = PropertiesService.getScriptProperties();
  const right = (store.getProperty('TEAM_PIN') || '').trim();
  if (right.length < CONFIG.pinLength) return refuse('The team PIN has not been set up yet.');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return fail_('The system is busy. Please try again.');
  try {
    let wrong = JSON.parse(store.getProperty('WRONG_PINS') || '{"count":0,"since":0}');
    if (Date.now() - wrong.since > CONFIG.lockMinutes * 60000) wrong = { count: 0, since: Date.now() };
    if (wrong.count >= CONFIG.wrongPins) return refuse('Too many wrong PINs. Try again in ' + CONFIG.lockMinutes + ' minutes.');
    if (String(pin || '').trim() === right) return null;
    wrong.count++;
    store.setProperty('WRONG_PINS', JSON.stringify(wrong));
    return refuse('That PIN is not right.');
  } finally {
    lock.releaseLock();
  }
}

/** Returns {ok, booking} or {ok: false, error}. */
function bookMeeting_(input) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail_('Another booking is being saved. Please try again.');
  try {
    checkAccount_();
    const details = readInput_(input);
    const clash = findClash_(details);
    if (clash) return fail_('That time overlaps "' + clash.title + '" (' + clash.when + '). Nothing was sent.');

    const event = createEvent_(details);
    try {
      const link = meetLink_(event);
      sendEmail_(details, confirmationEmail_(details, link), event, link);
    } catch (error) {
      // Without the email the client has no link, so do not leave a stray event.
      Calendar.Events.remove(CALENDAR_ID, event.id, { sendUpdates: 'none' });
      throw error;
    }
    return { ok: true, booking: toBooking_(Calendar.Events.get(CALENDAR_ID, event.id)) };
  } catch (error) {
    console.error(error);
    return fail_(error.message);
  } finally {
    lock.releaseLock();
  }
}

/** Meetings booked with this tool that have not finished yet. */
function listMeetings_() {
  try {
    checkAccount_();
    const items = Calendar.Events.list(CALENDAR_ID, {
      privateExtendedProperty: 'healoraBooking=1',
      timeMin: new Date().toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 50
    }).items || [];
    return { ok: true, meetings: items.map(toBooking_), zones: COMMON_ZONES };
  } catch (error) {
    console.error(error);
    return fail_(error.message);
  }
}

/** Removes the meeting and tells the client by email. */
function cancelMeeting_(id) {
  try {
    checkAccount_();
    const event = Calendar.Events.get(CALENDAR_ID, String(id));
    const saved = (event.extendedProperties || {}).private || {};
    if (saved.healoraBooking !== '1') throw new Error('That meeting was not booked with this tool.');
    if (event.status === 'cancelled') throw new Error('That meeting is already cancelled.');
    const details = {
      name: saved.clientName,
      email: saved.clientEmail,
      zone: saved.clientZone || CONFIG.timeZone,
      start: new Date(event.start.dateTime),
      end: new Date(event.end.dateTime)
    };
    Calendar.Events.remove(CALENDAR_ID, event.id, { sendUpdates: 'none' });
    try {
      sendEmail_(details, cancellationEmail_(details));
    } catch (error) {
      console.error(error);
      return fail_('The meeting was removed, but the email to ' + details.email + ' failed. Please tell the client yourself.');
    }
    return { ok: true };
  } catch (error) {
    console.error(error);
    return fail_(error.message);
  }
}

// ---------- helpers ----------

function fail_(message) {
  return { ok: false, error: message };
}

function checkAccount_() {
  const current = Session.getEffectiveUser().getEmail().toLowerCase();
  if (current !== CONFIG.account) {
    throw new Error('This tool must run from ' + CONFIG.account + ', but it is running from ' + current + '.');
  }
}

function readInput_(input) {
  const text = function (key, max) {
    return String((input || {})[key] || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
  };
  const name = text('name', 80);
  const email = text('email', 254).toLowerCase();
  const phone = text('phone', 40);
  const topic = text('topic', 200);
  const date = text('date', 10);
  const time = text('time', 5);
  const zone = text('zone', 60) || CONFIG.timeZone;

  if (!name) throw new Error("Enter the client's name.");
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/.test(email)) throw new Error('Check the email address.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new Error('Choose a date and time.');

  checkZone_(zone);

  const start = Utilities.parseDate(date + ' ' + time, zone, 'yyyy-MM-dd HH:mm');
  // Rejects times that do not exist, such as the hour skipped when clocks go forward.
  if (format_(start, 'yyyy-MM-dd HH:mm', zone) !== date + ' ' + time) throw new Error('That date or time does not exist.');
  if (start.getTime() <= Date.now()) throw new Error('That time has already passed.');

  return {
    name: name, email: email, phone: phone, topic: topic, zone: zone,
    start: start, end: new Date(start.getTime() + CONFIG.minutes * 60000)
  };
}

/** Utilities treats an unknown zone as GMT without complaining, so check the name first. */
function checkZone_(zone) {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
  } catch (error) {
    throw new Error('Choose a time zone from the list.');
  }
}

function zoneLabel_(zone) {
  return COMMON_ZONES[zone] || zone.split('/').pop().replace(/_/g, ' ') + ' time';
}

/** For example "09:00 to 09:45 US Eastern time". */
function timeRange_(start, end, zone) {
  return format_(start, 'HH:mm', zone) + ' to ' + format_(end, 'HH:mm', zone) + ' ' + zoneLabel_(zone);
}

function findClash_(details) {
  const items = Calendar.Events.list(CALENDAR_ID, {
    timeMin: details.start.toISOString(),
    timeMax: details.end.toISOString(),
    singleEvents: true
  }).items || [];
  const busy = items.filter(function (event) {
    // All-day entries and entries marked "free" do not block a meeting.
    return event.start && event.start.dateTime && event.transparency !== 'transparent';
  })[0];
  if (!busy) return null;
  return {
    title: busy.summary || 'a busy slot',
    when: timeRange_(new Date(busy.start.dateTime), new Date(busy.end.dateTime), details.zone)
  };
}

function createEvent_(details) {
  const notes = ['Client: ' + details.name, 'Email: ' + details.email];
  if (details.phone) notes.push('Phone: ' + details.phone);
  if (details.topic) notes.push('About: ' + details.topic);
  notes.push('Client time: ' + timeRange_(details.start, details.end, details.zone));
  return Calendar.Events.insert({
    summary: 'HealOra meeting with ' + details.name,
    description: notes.join('\n'),
    start: { dateTime: details.start.toISOString(), timeZone: CONFIG.timeZone },
    end: { dateTime: details.end.toISOString(), timeZone: CONFIG.timeZone },
    attendees: [{ email: details.email, displayName: details.name }],
    guestsCanInviteOthers: false,
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 15 }] },
    extendedProperties: {
      private: { healoraBooking: '1', clientName: details.name, clientEmail: details.email, clientZone: details.zone }
    },
    conferenceData: {
      createRequest: { requestId: Utilities.getUuid(), conferenceSolutionKey: { type: 'hangoutsMeet' } }
    }
  }, CALENDAR_ID, { conferenceDataVersion: 1, sendUpdates: 'none' });
}

/** Google sometimes needs a moment to create the Meet room. */
function meetLink_(event) {
  let current = event;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (current.hangoutLink) return current.hangoutLink;
    Utilities.sleep(1000);
    current = Calendar.Events.get(CALENDAR_ID, event.id);
  }
  throw new Error('Google did not create a Meet link, so nothing was booked or sent. Please try again.');
}

function toBooking_(event) {
  const saved = (event.extendedProperties || {}).private || {};
  const zone = saved.clientZone || CONFIG.timeZone;
  const start = new Date(event.start.dateTime);
  return {
    id: event.id,
    name: saved.clientName || '',
    email: saved.clientEmail || '',
    day: format_(start, 'EEE d MMM yyyy', zone),
    time: timeRange_(start, new Date(event.end.dateTime), zone),
    ukTime: zone === CONFIG.timeZone ? '' : format_(start, 'EEE d MMM, HH:mm', CONFIG.timeZone) + ' UK time',
    link: event.hangoutLink || ''
  };
}

function format_(date, pattern, zone) {
  return Utilities.formatDate(date, zone, pattern);
}

// ---------- emails ----------

function sendEmail_(details, email, event, link) {
  const message = {
    to: details.email,
    name: 'HealOra',
    replyTo: CONFIG.account,
    subject: email.subject,
    body: email.text,
    htmlBody: email.html
  };
  if (event) {
    message.attachments = [Utilities.newBlob(calendarFile_(details, event, link), 'text/calendar', 'healora-meeting.ics')];
  }
  MailApp.sendEmail(message);
}

function confirmationEmail_(details, link) {
  const day = format_(details.start, 'EEEE d MMMM yyyy', details.zone);
  const time = timeRange_(details.start, details.end, details.zone);
  const intro = 'Thank you for speaking with us. Your online meeting with HealOra is booked.';
  const join = 'Open the link at the meeting time. It works in a browser on a computer, or in the Google Meet app on a phone.';
  const change = 'Need a different time? Reply to this email or call ' + CONFIG.phone + '.';
  const text = ['Hello ' + details.name + ',', '', intro, '', 'Date: ' + day, 'Time: ' + time, 'Length: ' + CONFIG.minutes + ' minutes']
    .concat(details.topic ? ['About: ' + details.topic] : [])
    .concat(['', 'Join with Google Meet: ' + link, '', join, '', change, '', 'HealOra', CONFIG.website, '', CONFIG.legal])
    .join('\n');
  const rows = [['Date', day], ['Time', time], ['Length', CONFIG.minutes + ' minutes']]
    .concat(details.topic ? [['About', details.topic]] : []);
  return {
    subject: 'Your HealOra meeting: ' + format_(details.start, 'EEE d MMM, HH:mm', details.zone) + ' ' + zoneLabel_(details.zone),
    text: text,
    html: emailLayout_('Your meeting is booked',
      paragraph_('Hello ' + details.name + ',') + paragraph_(intro) + table_(rows) +
      '<p style="margin:26px 0 10px"><a href="' + escape_(link) + '" style="display:inline-block;background:#0d3b29;color:#ffffff;' +
      'text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:8px">Join with Google Meet</a></p>' +
      '<p style="margin:0 0 22px;font-size:14px"><a href="' + escape_(link) + '" style="color:#0d3b29">' + escape_(link) + '</a></p>' +
      paragraph_(join) + paragraph_(change))
  };
}

function cancellationEmail_(details) {
  const when = format_(details.start, 'EEEE d MMMM yyyy', details.zone) + ' at ' + format_(details.start, 'HH:mm', details.zone) + ' ' + zoneLabel_(details.zone);
  const intro = 'Your HealOra meeting on ' + when + ' has been cancelled, and its Google Meet link should no longer be used.';
  const change = 'To arrange another time, reply to this email or call ' + CONFIG.phone + '.';
  return {
    subject: 'Cancelled: your HealOra meeting on ' + format_(details.start, 'EEE d MMM, HH:mm', details.zone) + ' ' + zoneLabel_(details.zone),
    text: ['Hello ' + details.name + ',', '', intro, '', change, '', 'HealOra', CONFIG.website, '', CONFIG.legal].join('\n'),
    html: emailLayout_('Your meeting is cancelled',
      paragraph_('Hello ' + details.name + ',') + paragraph_(intro) + paragraph_(change))
  };
}

function emailLayout_(heading, content) {
  return '<div style="background:#f1eee2;padding:28px 12px;font-family:Arial,Helvetica,sans-serif;color:#131a10">' +
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden">' +
    '<div style="background:#0d3b29;padding:20px 28px;color:#cdf463;font-size:22px;font-weight:bold">HealOra</div>' +
    '<div style="padding:28px;font-size:16px;line-height:1.6">' +
    '<h1 style="margin:0 0 18px;font-size:24px;line-height:1.25;color:#131a10">' + escape_(heading) + '</h1>' + content + '</div>' +
    '<div style="padding:18px 28px;border-top:1px solid #e4e0d2;font-size:12px;line-height:1.5;color:#5b6654">' +
    '<a href="' + CONFIG.website + '" style="color:#5b6654">www.healora.org</a><br>' + escape_(CONFIG.legal) + '</div></div></div>';
}

function paragraph_(text) {
  return '<p style="margin:0 0 16px">' + escape_(text) + '</p>';
}

function table_(rows) {
  return '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:16px">' +
    rows.map(function (row) {
      return '<tr><td style="padding:9px 16px 9px 0;width:70px;color:#5b6654;vertical-align:top;border-top:1px solid #e4e0d2">' + escape_(row[0]) +
        '</td><td style="padding:9px 0;font-weight:bold;border-top:1px solid #e4e0d2">' + escape_(row[1]) + '</td></tr>';
    }).join('') + '</table>';
}

function escape_(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** An "add to calendar" file for clients who do not use Google Calendar. */
function calendarFile_(details, event, link) {
  const stamp = function (date) {
    return Utilities.formatDate(date, 'UTC', "yyyyMMdd'T'HHmmss'Z'");
  };
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HealOra//Meeting booker//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    'UID:' + event.iCalUID,
    'DTSTAMP:' + stamp(new Date()),
    'DTSTART:' + stamp(details.start),
    'DTEND:' + stamp(details.end),
    'SUMMARY:Meeting with HealOra',
    'DESCRIPTION:Join with Google Meet: ' + link,
    'LOCATION:' + link,
    'END:VEVENT', 'END:VCALENDAR', ''
  ].join('\r\n');
}
