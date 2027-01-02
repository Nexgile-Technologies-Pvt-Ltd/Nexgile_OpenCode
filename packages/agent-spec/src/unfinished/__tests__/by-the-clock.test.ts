/** "Your technician comes at 14:00", and the system says it by the clock of Greenwich (docs/agents/unfinished-letters.md#the-time-of-greenwich). */
import { describe, expect, test } from 'bun:test'
import { asksPerson, Given, otherwiseOfTexts, otherwiseWaitsFrom } from '../index.ts'

const found = (record: unknown): string => `Result of find-appointment:\n${JSON.stringify(record)}`
const VISIT = found({ customer: 'Anna Miller', start: '2027-01-08T14:00:00Z', end: '2027-01-08T15:00:00Z' })
const BERLIN = { today: '2027-01-04', timeZone: 'Europe/Berlin' }

const look = (text: string, read: readonly string[], reader = BERLIN, input?: unknown) => otherwiseOfTexts([{ path: '/text', text }], new Given(['You answer letters of customers.', ...read], read), reader, input)
/** `14:00 > 2027-01-08T15:00:00+01:00[Europe/Berlin]` */
const says = (...given: Parameters<typeof look>): string[] => look(...given).map(({ kind, written, is }) => (kind === 'other_clock' ? `${written} > ${is}` : kind))
const AT_THREE = '2027-01-08T15:00:00+01:00[Europe/Berlin]'

describe('the digits of a moment in a letter', () => {
  test('with the moment as the agent has read it, and a person is asked when it stays there', () => {
    const all = look('Dear Anna, your technician comes on Friday, 8 January at 14:00 and brings the lamp.', [VISIT])
    expect(all).toEqual([{ kind: 'other_clock', path: '/text', written: '14:00', read: '2027-01-08T14:00:00Z', is: AT_THREE }])
    expect(all.every(asksPerson)).toBeTrue()
  })

  test.each([
    ['Dear Anna, he comes on Friday at 2 pm.', '2 pm'],
    ['Dear Anna, he comes on 8 January 2027, at two o’clock.', 'two o’clock'],
    ['Dear Anna, he comes at 14:00. Please be at home.', '14:00'],
    ['Liebe Anna, er kommt am Freitag um 14 Uhr zu Ihnen.', '14 Uhr'],
    ['Liebe Anna, er kommt am 8.1.2027 um 14.00 Uhr zu Ihnen.', '14.00 Uhr'],
    ['Bonjour Anna, il vient vendredi à 14h00 chez vous.', '14h00'],
    ['Hola Anna, viene el viernes a las 14:00 a su casa.', '14:00'],
    ['Ciao Anna, viene venerdì 8 gennaio alle 14:00 da lei.', '14:00'],
    ['Beste Anna, hij komt vrijdag om 14.00 uur bij u langs.', '14.00 uur'],
  ])('%s', (letter, written) => expect(says(letter, [VISIT])).toEqual([`${written} > ${AT_THREE}`]))

  test('from two to three is from three to four, although it is three o’clock once in both', () => {
    expect(says('Dear Anna, he comes on Friday between 14:00 and 15:00.', [VISIT])).toEqual([`14:00 > ${AT_THREE}`, '15:00 > 2027-01-08T16:00:00+01:00[Europe/Berlin]'])
    expect(says('Dear Anna, he comes on Friday between 15:00 and 16:00.', [VISIT])).toEqual([])
    const free = found({ free: ['2027-01-08T13:00:00Z', '2027-01-08T14:00:00Z', '2027-01-08T15:00:00Z'] })
    expect(says('Dear Anna, we have time on Friday at 13:00, 14:00 or 15:00.', [free])).toHaveLength(3)
    expect(says('Dear Anna, we have time on Friday at 14:00, 15:00 or 16:00.', [free])).toEqual([])
    expect(says('Dear Anna, we have time on Friday at 14:00 or 16:00.', [free])).toEqual([])
  })

  test.each([
    ['as Microsoft writes it', { start: { dateTime: '2027-01-08T14:00:00.0000000', timeZone: 'UTC' } }],
    ['as Salesforce writes it', { StartDateTime: '2027-01-08T14:00:00.000+0000' }],
    ['as a database writes it', { starts: '2027-01-08 14:00:00+00' }],
    ['in the name of the field', { start_utc: '2027-01-08 14:00' }],
    ['in the name of the field, in one word', { startUTC: '2027-01-08T14:00:00' }],
    ['with the zone beside all of them', { time_zone: 'Etc/UTC', items: [{ start: '2027-01-08T14:00:00' }] }],
    ['in a sentence', 'The technician is booked for 2027-01-08T14:00:00Z at her address.'],
    ['in a record inside of a text, as a server of tools gives it', { content: [{ type: 'text', text: 'Found one:\n{"start":{"dateTime":"2027-01-08T14:00:00","timeZone":"UTC"}}' }] }],
    ['in a calendar file', 'BEGIN:VEVENT\r\nDTSTART:20270108T140000Z\r\nDTEND:20270108T153000Z\r\nSUMMARY:The lamp\r\nEND:VEVENT'],
    ['in a record that was cut off', { cut: 1 }],
  ])('%s', (what, record) => {
    const text = what.endsWith('cut off') ? '{"start":{"dateTime":"2027-01-08T14:00:00.0000000","timeZone":"UTC"},"note":"The lam' : typeof record === 'string' ? record : found(record)
    expect(says('Dear Anna, he comes on Friday at 14:00.', [text])).toEqual([`14:00 > ${AT_THREE}`])
  })

  test('a calendar file of somebody here says the time here', () => {
    const invitation = 'BEGIN:VEVENT\r\nDTSTART;TZID=Europe/Berlin:20270108T140000\r\nDTSTAMP:20270104T140000Z\r\nEND:VEVENT'
    expect(says('Dear Anna, he comes on Friday at 14:00.', [invitation])).toEqual([])
  })

  test('the moment in the field beside the letter', () => {
    const input = { start: '2027-01-08T14:00:00Z', text: 'Dear Anna, he comes on Friday at 14:00.' }
    expect(says(input.text, [], BERLIN, input)).toEqual([`14:00 > ${AT_THREE}`])
  })

  test.each<[string, string, unknown[]]>([
    ['it is right', 'Dear Anna, he comes on Friday at 15:00.', []],
    ['the letter says by which clock', 'Dear Anna, he comes on Friday at 14:00 UTC.', []],
    ['the letter says both', 'Dear Anna, he comes on Friday at 14:00 GMT (15:00 in Berlin).', []],
    ['the letter says both, and one of them with its place', 'Dear Anna, he comes on Friday at 14:00, which is 15:00 Berlin time.', []],
    ['on another day', 'Dear Anna, he comes on Monday at 14:00.', []],
    ['another appointment is really at two', 'Dear Anna, he comes on Friday at 14:00.', [{ start: '2027-01-08T13:00:00Z' }]],
    ['another one says its clock', 'Dear Anna, he comes on Friday at 14:00.', [{ start: '2027-01-08T14:00:00+01:00' }]],
    ['another one says no clock', 'Dear Anna, he comes on Friday at 14:00.', [{ start_local: '2027-01-08T14:00:00' }]],
    ['it stands there without a day', 'Dear Anna, please call us on Friday before 14:00.', ['We are here from 9:00 to 14:00.']],
    ['it holds for every week', 'Dear Anna, we are here every Friday until 14:00.', []],
    ['the appointment is in London', 'Dear Anna, he comes on Friday at 14:00.', [{ place: 'London', timeZone: 'Europe/London' }]],
    ['it is quoted', 'Dear Anna, you wrote "he comes on Friday at 14:00", and that is not so.', []],
    ['it is a number', 'Dear Anna, on Friday you get 14 lamps, and the lamp 14.00 in white.', []],
  ])('%s: nothing is said', (_, letter, more) => expect(says(letter, [VISIT, ...more.map((one) => (typeof one === 'string' ? one : found(one)))])).toEqual([]))

  test('the clock here is the one of Greenwich, or nobody knows it', () => {
    const letter = 'Dear Anna, he comes on Friday at 14:00.'
    expect(says(letter, [VISIT], { ...BERLIN, timeZone: 'Europe/London' })).toEqual([])
    expect(says(letter, [VISIT], { ...BERLIN, timeZone: 'UTC' })).toEqual([])
    expect(look(letter, [VISIT], { today: '2027-01-04' } as never)).toEqual([])
    // in summer London is an hour ahead
    expect(says('Dear Anna, he comes on 9 July at 14:00.', [found({ start: '2027-07-09T14:00:00Z' })], { ...BERLIN, timeZone: 'Europe/London' })).toEqual(['14:00 > 2027-07-09T15:00:00+01:00[Europe/London]'])
  })

  test('without a day, what is over is no appointment', () => {
    expect(says('Dear Anna, please call us before 14:00.', [found({ seen: '2026-12-30T14:00:00Z' })])).toEqual([])
    expect(says('Dear Anna, your letter came in at 14:03 on 30 December.', [found({ received: '2026-12-30T14:03:22Z' })])).toEqual(['14:03 > 2026-12-30T15:03:22+01:00[Europe/Berlin]'])
  })
})

describe('a day that a system keeps as the moment at which it begins', () => {
  const DUE = found({ invoice: 'R-1', due: '2027-04-02T22:00:00.000Z' })
  const IS = '2027-04-03[Europe/Berlin]'

  test.each([
    ['Dear Anna, please pay by 2 April 2027.', '2 April 2027'], ['Dear Anna, please pay by 2 April.', '2 April'], ['Liebe Anna, bitte zahlen Sie bis zum 02.04.2027.', '02.04.2027'], ['Bonjour Anna, merci de payer avant le 2 avril 2027.', '2 avril 2027'],
  ])('%s', (letter, written) => expect(look(letter, [DUE])).toEqual([{ kind: 'other_clock', path: '/text', written, read: '2027-04-02T22:00:00.000Z', is: IS }]))

  test.each<[string, string, unknown[]]>([
    ['it is right', 'Dear Anna, please pay by 3 April 2027.', []],
    ['both days', 'Dear Anna, please pay from 2 April to 3 April 2027.', []],
    ['the other day stands there too', 'Dear Anna, please pay by 2 April 2027.', [{ sent: '2027-04-02' }]],
    ['the other day stands there in words', 'Dear Anna, please pay by 2 April 2027.', ['I can pay on 2 April.']],
    ['something else is on this day', 'Dear Anna, please pay by 2 April 2027.', [{ sent: '2027-04-02T09:00:00Z' }]],
    ['it is a day of another year', 'Dear Anna, you have paid on 2 April 2026.', []],
  ])('%s: nothing is said', (_, letter, more) => expect(says(letter, [DUE, ...more.map((one) => (typeof one === 'string' ? one : found(one)))])).toEqual([]))

  test('the midnight of Greenwich is a day, wherever somebody is', () => {
    const NEW_YORK = { ...BERLIN, timeZone: 'America/New_York' }
    expect(says('Dear Anna, please pay by 3 April 2027.', [found({ due: '2027-04-03T00:00:00Z' })], NEW_YORK)).toEqual([])
    expect(says('Dear Anna, please pay by 3 April 2027.', [found({ due: '2027-04-03T04:00:00Z' })], NEW_YORK)).toEqual([])
    expect(says('Dear Anna, he came on 3 April 2027.', [found({ came: '2027-04-03T02:10:00Z' })], NEW_YORK)).toEqual(['3 April 2027 > 2027-04-02[America/New_York]'])
  })

  test('the last minute of a day in Greenwich is that day, and the last one in Berlin is that one', () => {
    for (const until of ['2027-04-02T23:59:59Z', '2027-04-02T23:59:59.999Z', '2027-04-02T21:59:59Z']) expect([until, says('Dear Anna, the offer holds until 2 April 2027.', [found({ until })])]).toEqual([until, []])
  })

  test('with its time it is told once', () => {
    expect(says('Dear Anna, it came on 7 January at 23:10.', [found({ came: '2027-01-07T23:10:00Z' })])).toEqual(['23:10 > 2027-01-08T00:10:00+01:00[Europe/Berlin]'])
  })

  test('the day in numbers counts as the one that it is here', () => {
    const reader = { ...BERLIN, here: { days: 'day_first' as const } }
    expect(look('Dear Anna, please pay by 04/03/2027.', [DUE], reader)).toMatchObject([{ kind: 'other_day', read: '2027-04-02T22:00:00.000Z', is: '2027-03-04' }])
    expect(look('Dear Anna, please pay by 03/04/2027.', [DUE], reader)).toEqual([])
  })
})

/** Whoever writes by the clock of the place never hears a word, and whoever copies the digits does each time. */
test('right and wrong letters in eight languages and seven places', () => {
  const LETTER: Record<string, (day: string, time: string) => string> = {
    en: (d, t) => `Dear Anna, your technician comes on ${d} at ${t} and brings the lamp.`, de: (d, t) => `Liebe Anna, Ihr Techniker kommt am ${d} um ${t} Uhr und bringt die Lampe.`, fr: (d, t) => `Bonjour Anna, votre technicien vient le ${d} à ${t} avec la lampe.`,
    es: (d, t) => `Hola Anna, su técnico viene el ${d} a las ${t} con la lámpara.`, it: (d, t) => `Ciao Anna, il tecnico viene il ${d} alle ${t} con la lampada.`, nl: (d, t) => `Beste Anna, uw monteur komt op ${d} om ${t} uur met de lamp.`,
    pt: (d, t) => `Olá Anna, o técnico vem no dia ${d} às ${t} com a lâmpada.`, pl: (d, t) => `Dzień dobry Anna, technik przyjdzie ${d} o ${t} z lampą.`,
  }
  let [right, wrong] = [0, 0]
  for (const timeZone of ['Europe/Berlin', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Asia/Kolkata', 'Australia/Sydney'])
    for (const moment of ['2027-01-08T14:00:00Z', '2027-07-09T07:30:00Z', '2027-03-28T01:00:00Z', '2027-10-31T22:45:00Z'])
      for (const [language, letter] of Object.entries(LETTER)) {
        const at = (zone: string): string => letter(new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: zone }).format(new Date(moment)), new Intl.DateTimeFormat('de', { timeStyle: 'short', timeZone: zone }).format(new Date(moment)))
        const reader = { today: '2027-01-04', timeZone }
        expect([timeZone, moment, language, says(at(timeZone), [found({ start: moment })], reader)]).toEqual([timeZone, moment, language, []])
        right++
        if (at(timeZone) === at('UTC')) continue
        expect([timeZone, moment, language, says(at('UTC'), [found({ start: moment })], reader).length]).toEqual([timeZone, moment, language, 1])
        wrong++
      }
  expect([right, wrong]).toEqual([224, 208])
})

describe('while it is still being written', () => {
  const given = new Given(['You answer letters.', VISIT], [VISIT])
  const waits = (text: string) => otherwiseWaitsFrom(text, given, BERLIN)
  test('nobody reads a time that is not whole yet, and from the wrong one on nothing', () => {
    expect(waits('Dear Anna, he comes on Friday at 1')).toEqual({ at: 33, isForGood: false })
    expect(waits('Dear Anna, he comes on Friday at 14:0')).toEqual({ at: 33, isForGood: false })
    expect(waits('Dear Anna, he comes on Friday at 14:00')).toEqual({ at: 33, isForGood: false })
    expect(waits('Dear Anna, he comes on Friday at 14:00 and brings')).toEqual({ at: 33, isForGood: true })
    expect(waits('Dear Anna, he comes on Friday at 15:00 and brings')).toBeNull()
  })
})

test('a long record costs next to nothing, and is read once', () => {
  const read = [found(Array.from({ length: 3000 }, (_, at) => ({ id: `L-${at}`, start: new Date(Date.UTC(2027, 0, 1, 0, at * 7)).toISOString(), note: 'The lamp is broken since 3 April 2027' })))]
  const given = new Given(['You answer letters.', ...read], read)
  const letter = { path: '/text', text: 'Dear Anna, your technician comes on 9 March at 14:00, and the repair costs 1.250 EUR.' }
  otherwiseOfTexts([letter], given, BERLIN)
  const began = performance.now()
  for (let more = 0; more < 20; more++) otherwiseOfTexts([letter], given, BERLIN)
  expect(performance.now() - began).toBeLessThan(600)
})
