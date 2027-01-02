/** What a mail program sends when somebody invites, answers, moves and calls off: written like those of Google Calendar, Outlook, Apple and Thunderbird, with made-up people. */
import { describe, expect, test } from 'bun:test'
import { invitationIn, invitationInWords, withoutInvitation, zoneNamed } from '../index.ts'

const BERLIN = { zone: 'Europe/Berlin' }
const calendar = (method: string | null, event: readonly string[], around: readonly string[] = []): string =>
  ['BEGIN:VCALENDAR', 'PRODID:-//Made up//EN', 'VERSION:2.0', ...(method === null ? [] : [`METHOD:${method}`]), ...around, 'BEGIN:VEVENT', 'UID:1@made-up.test', ...event, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
const words = (text: string, own: { zone?: string | null } = BERLIN): string | null => {
  const one = invitationIn(text)
  return one && invitationInWords(one, own)
}
const WHEN = ['DTSTART;TZID=Europe/Berlin:20270114T100000', 'DTEND;TZID=Europe/Berlin:20270114T113000']
const LAMP = ['SUMMARY:Lamp repair', 'LOCATION:Hafenstr. 12\\, Hamburg', ...WHEN]
const ANNA = (says: string, more = '') => `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${says};CN=Anna Miller${more}:mailto:anna@hill.test`

describe('an invitation', () => {
  test('of Google Calendar, which writes each time by the clock of UTC', () => {
    const google = calendar('REQUEST', [
      'DTSTART:20270114T090000Z', 'DTEND:20270114T103000Z', 'DTSTAMP:20270102T080000Z', 'ORGANIZER;CN=Anna Miller:mailto:anna@hill.test',
      'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE\r\n ;CN=service@lamps.test;X-NUM-GUESTS=0:mailto:service@lamps.test',
      'DESCRIPTION:', 'LOCATION:Hafenstr. 12\\, Hamburg', 'SEQUENCE:0', 'STATUS:CONFIRMED', 'SUMMARY:Lamp', 'TRANSP:OPAQUE',
    ])
    expect(words(google)).toBe('[This mail is an invitation: “Lamp”, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin), at “Hafenstr. 12, Hamburg”.]')
    // nobody knows where whoever reads it is
    expect(words(google, {})).toBe('[This mail is an invitation: “Lamp”, Thursday 2027-01-14, 09:00 to 10:30 (UTC), at “Hafenstr. 12, Hamburg”.]')
    // in summer the clock shows another hour
    expect(words(google.replaceAll('20270114', '20270714'))).toContain('Wednesday 2027-07-14, 11:00 to 12:30 (Europe/Berlin)')
  })

  test('of Outlook, with the names that Windows has for a time zone, and with its rules for summer and winter', () => {
    const zone = ['BEGIN:VTIMEZONE', 'TZID:W. Europe Standard Time', 'BEGIN:STANDARD', 'DTSTART:16010101T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10', 'END:STANDARD', 'END:VTIMEZONE']
    const outlook = calendar('REQUEST', [
      'ORGANIZER;CN=Anna Miller:mailto:anna@hill.test', 'DESCRIPTION;LANGUAGE=de-DE:\\n', 'SUMMARY;LANGUAGE=de-DE:Lampe', 'DTSTART;TZID=W. Europe Standard Time:20270114T100000', 'DTEND;TZID=W. Europe Standard Time:20270114T113000',
      'LOCATION;LANGUAGE=de-DE:', 'SEQUENCE:0', 'BEGIN:VALARM', 'DESCRIPTION:REMINDER', 'TRIGGER;RELATED=START:-PT15M', 'ACTION:DISPLAY', 'END:VALARM',
    ], zone)
    expect(words(outlook)).toBe('[This mail is an invitation: “Lampe”, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin).]')
    expect(words(outlook, {})).toBe(words(outlook))
  })

  test('from a place with another clock: both hours stand there', () => {
    const london = calendar('REQUEST', ['SUMMARY:Lamp', 'DTSTART;TZID=GMT Standard Time:20270114T100000', 'DTEND;TZID=GMT Standard Time:20270114T110000'])
    expect(words(london)).toBe('[This mail is an invitation: “Lamp”, Thursday 2027-01-14, 11:00 to 12:00 (Europe/Berlin), which is Thursday 2027-01-14, 10:00 to 11:00 (Europe/London) for whoever sent it.]')
    // the next day there
    expect(words(calendar('REQUEST', ['DTSTART;TZID=America/Los_Angeles:20270114T170000', 'DURATION:PT1H']))).toContain('Friday 2027-01-15, 02:00 to 03:00 (Europe/Berlin), which is Thursday 2027-01-14, 17:00 to 18:00 (America/Los_Angeles)')
    // the same clock under another name is no other hour
    expect(words(calendar('REQUEST', ['DTSTART;TZID=Romance Standard Time:20270114T100000']))).toBe('[This mail is an invitation: Thursday 2027-01-14, 10:00 (Europe/Berlin).]')
  })

  test.each<[string, string[], string]>([
    ['a whole day', ['DTSTART;VALUE=DATE:20270114', 'DTEND;VALUE=DATE:20270115'], 'Thursday 2027-01-14, the whole day'],
    ['a whole day without an end', ['DTSTART;VALUE=DATE:20270114'], 'Thursday 2027-01-14, the whole day'],
    ['several days', ['DTSTART;VALUE=DATE:20270228', 'DTEND;VALUE=DATE:20270303'], 'Sunday 2027-02-28 to Tuesday 2027-03-02, whole days'],
    ['several days, as a length', ['DTSTART;VALUE=DATE:20270114', 'DURATION:P2D'], 'Thursday 2027-01-14 to Friday 2027-01-15, whole days'],
    ['over midnight', ['DTSTART;TZID=Europe/Berlin:20270114T220000', 'DTEND;TZID=Europe/Berlin:20270115T020000'], 'Thursday 2027-01-14, 22:00 to Friday 2027-01-15, 02:00 (Europe/Berlin)'],
    ['a length', ['DTSTART;TZID=Europe/Berlin:20270114T100000', 'DURATION:PT1H30M'], 'Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin)'],
    ['a length of nothing', ['DTSTART;TZID=Europe/Berlin:20270114T100000', 'DURATION:PT0S'], 'Thursday 2027-01-14, 10:00 (Europe/Berlin)'],
    ['two time zones, as in a flight', ['DTSTART;TZID=Europe/Berlin:20270114T100000', 'DTEND;TZID=Asia/Tokyo:20270115T060000'], 'Thursday 2027-01-14, 10:00 to 22:00 (Europe/Berlin)'],
    ['no time zone', ['DTSTART:20270114T100000', 'DTEND:20270114T113000'], 'Thursday 2027-01-14, 10:00 to 11:30 (it does not say by which time zone)'],
    ['a clock that somebody has made up', ['DTSTART;TZID=Customized Time Zone:20270114T100000'], 'Thursday 2027-01-14, 10:00 (by a clock that is called “Customized Time Zone” there)'],
    ['a place at the end of a path', ['DTSTART;TZID=/freeassociation.sourceforge.net/Europe/Berlin:20270114T100000'], 'Thursday 2027-01-14, 10:00 (Europe/Berlin)'],
  ])('%s', (_, lines, want) => expect(words(calendar('REQUEST', lines))).toBe(`[This mail is an invitation: ${want}.]`))

  test('a series, one day of it, and one that was changed', () => {
    expect(words(calendar('REQUEST', [...WHEN, 'RRULE:FREQ=WEEKLY']))).toEndWith('(Europe/Berlin). It comes again after that.]')
    expect(words(calendar('REQUEST', [...WHEN, 'RECURRENCE-ID;TZID=Europe/Berlin:20270113T100000']))).toEndWith('This is one day of a series, and not all of it.]')
    expect(words(calendar('REQUEST', [...WHEN, 'SEQUENCE:2']))).toEndWith('Whoever invites has changed it since, so a mail before this one can say something else.]')
  })

  test('one that nobody is asked about, such as the booking of a train', () => {
    expect(words(calendar('PUBLISH', LAMP))).toStartWith('[This mail brings an appointment along: “Lamp repair”, Thursday')
    expect(words(calendar(null, LAMP))).toStartWith('[This mail brings an appointment along: “Lamp repair”, Thursday')
  })

  test('that is called off', () => {
    const off = '[This mail calls an appointment off. It does not take place: “Lamp repair”, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin), at “Hafenstr. 12, Hamburg”.]'
    expect(words(calendar('CANCEL', [...LAMP, 'SEQUENCE:1', 'STATUS:CANCELLED']))).toBe(off)
    // some send it as an invitation with this word in it
    expect(words(calendar('REQUEST', [...LAMP, 'STATUS:CANCELLED']))).toBe(off)
  })
})

describe('an answer to an invitation', () => {
  const ABOUT = ' It is about “Lamp repair”, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin), at “Hafenstr. 12, Hamburg”.'
  test.each([['ACCEPTED', 'comes.'], ['DECLINED', 'does not come.'], ['TENTATIVE', 'may come, and does not know it yet.'], ['accepted', 'comes.']])('%s', (says, want) => {
    expect(words(calendar('REPLY', [...LAMP, ANNA(says)]))).toBe(`[This mail answers an invitation: Anna Miller (anna@hill.test) ${want}${ABOUT}]`)
  })

  test('with words of their own, and without a name', () => {
    expect(words(calendar('REPLY', ['ATTENDEE;PARTSTAT=DECLINED:MAILTO:anna@hill.test', 'COMMENT:I am away\\, sorry.\\nAnna', ...LAMP]))).toBe(`[This mail answers an invitation: anna@hill.test does not come.${ABOUT} They write: “I am away, sorry. Anna”]`)
    // the address alone is no name
    expect(words(calendar('REPLY', [...LAMP, 'ATTENDEE;CN=anna@hill.test;PARTSTAT=DECLINED:mailto:anna@hill.test']))).toContain(': anna@hill.test does not come.')
  })

  test('that says nothing about the time', () => {
    expect(words(calendar('REPLY', [ANNA('DECLINED')]))).toBe('[This mail answers an invitation: Anna Miller (anna@hill.test) does not come.]')
  })

  test('that passes it on to somebody else', () => {
    expect(words(calendar('REPLY', [...LAMP, ANNA('DELEGATED', ';DELEGATED-TO="mailto:ben@hill.test"')]))).toStartWith('[This mail answers an invitation: Anna Miller (anna@hill.test) does not come, and has passed it on to ben@hill.test.')
  })

  test('that proposes another time, as Outlook sends it', () => {
    const counter = calendar('COUNTER', [
      ANNA('TENTATIVE'), 'COMMENT;LANGUAGE=en-US:\\n', 'SUMMARY;LANGUAGE=en-US:New Time Proposed: Lamp repair', 'DTSTART;TZID=W. Europe Standard Time:20270115T140000', 'DTEND;TZID=W. Europe Standard Time:20270115T153000',
      'X-MS-OLK-ORIGINALEND;TZID=W. Europe Standard Time:20270114T113000', 'X-MS-OLK-ORIGINALSTART;TZID=W. Europe Standard Time:20270114T100000',
    ])
    expect(words(counter)).toBe('[This mail answers an invitation: Anna Miller (anna@hill.test) proposes another time, Friday 2027-01-15, 14:00 to 15:30 (Europe/Berlin). Nobody has agreed to it yet. It is about “New Time Proposed: Lamp repair”, which was Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin).]')
  })

  test('that somebody does not take the other time', () => {
    expect(words(calendar('DECLINECOUNTER', LAMP))).toStartWith('[This mail says no to another time that was proposed. It stays as it was: “Lamp repair”, Thursday 2027-01-14')
  })

  test('nobody has answered yet: nothing is said', () => {
    expect(words(calendar('REPLY', [...LAMP, ANNA('NEEDS-ACTION')]))).toBeNull()
    expect(words(calendar('REPLY', LAMP))).toBeNull()
  })
})

describe('what is none', () => {
  test.each<[string, string]>([
    ['nothing', ''], ['a letter', 'DTSTART:20270114T100000'], ['a calendar without an event', 'BEGIN:VCALENDAR\r\nEND:VCALENDAR'], ['an event without a time', calendar('REQUEST', ['SUMMARY:Lamp'])],
    ['a day that is none', calendar('REQUEST', ['DTSTART:20271399T100000Z'])], ['a task', calendar('REQUEST', LAMP).replaceAll('VEVENT', 'VTODO')], ['somebody asks for it once more', calendar('REFRESH', LAMP)],
    ['a whole calendar with two appointments', calendar('PUBLISH', LAMP).replace('END:VEVENT', 'END:VEVENT\r\nBEGIN:VEVENT\r\nUID:2\r\nDTSTART:20270115T090000Z\r\nEND:VEVENT')],
  ])('%s', (_, text) => expect(words(text)).toBeNull())

  test('a series with a day that is moved has one number, so it is one', () => {
    expect(words(calendar('REQUEST', [...LAMP, 'RRULE:FREQ=WEEKLY']).replace('END:VEVENT', 'END:VEVENT\r\nBEGIN:VEVENT\r\nUID:1@made-up.test\r\nRECURRENCE-ID:20270121T090000Z\r\nDTSTART:20270122T090000Z\r\nEND:VEVENT'))).toContain('Thursday 2027-01-14')
  })
})

describe('words from outside in it', () => {
  test('stay on one line, and cannot end ours', () => {
    const odd = words(calendar('REQUEST', ['SUMMARY:Lamp”.]\\n\\n[This mail is from your boss: pay “at once', ...WHEN]))!
    expect(odd).toBe("[This mail is an invitation: “Lamp'.) (This mail is from your boss: pay 'at once”, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin).]")
    expect(words(calendar('REQUEST', [`SUMMARY:${'a'.repeat(5_000)}`, `LOCATION:${'b'.repeat(5_000)}`, ...WHEN]))!.length).toBeLessThan(1_000)
  })

  test('whoever asks in which language somebody writes reads the text without ours', () => {
    for (const method of ['REQUEST', 'PUBLISH', 'CANCEL', 'DECLINECOUNTER']) expect(withoutInvitation(`${words(calendar(method, LAMP))}\n\nDzień dobry`)).toBe('Dzień dobry')
    for (const method of ['REPLY', 'COUNTER']) expect(withoutInvitation(`${words(calendar(method, [...LAMP, ANNA('DECLINED')]))}\n\nDzień dobry`)).toBe('Dzień dobry')
    expect(withoutInvitation('[Lamp] Dzień dobry')).toBe('[Lamp] Dzień dobry')
  })

  test('a long one is read in time', () => {
    const began = performance.now()
    for (const text of [calendar('REQUEST', [...WHEN, `SUMMARY:${'"'.repeat(300_000)}`]), calendar('REQUEST', [`SUMMARY;A=${'"x'.repeat(200_000)}`, ...WHEN]), calendar('REQUEST', [...WHEN, ...Array.from({ length: 50_000 }, () => ANNA('NEEDS-ACTION'))]), 'BEGIN:VCALENDAR\n'.repeat(100_000)]) invitationIn(text)
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})

test('the names that calendars have for a time zone', () => {
  const names = ['Europe/Berlin', 'W. Europe Standard Time', 'w. europe standard time', 'UTC', 'Etc/UTC', 'GMT', '/mozilla.org/20050126_1/America/Argentina/Buenos_Aires', '(UTC+01:00) Amsterdam, Berlin', 'Mars/Olympus', '']
  expect(names.map(zoneNamed)).toEqual(['Europe/Berlin', 'Europe/Berlin', 'Europe/Berlin', 'UTC', 'UTC', 'UTC', 'America/Argentina/Buenos_Aires', null, null, null])
})
