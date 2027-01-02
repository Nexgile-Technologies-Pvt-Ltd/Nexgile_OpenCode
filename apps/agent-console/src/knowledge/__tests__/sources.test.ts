/** The websites that a base reads by itself: what somebody writes about one, and what the card and the report say (KBS-6, #1999). */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import {
  addressIn, changedSource, countsOf, cronOf, dayAndTime, DAYS, givenOf, newSource, readsAnew, REPEATS, repeatText, secondWayText, siteOf, type Source, stateOfSource, takenOf, takenText, tookText, type Website, whyNothing, type WebsiteSource, whyOfPage, whyOfReading, type WrittenSource, writtenOf, wrongSource,
} from '../sources.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const WEBSITE: Website = { start: ['https://help.example.test/'], take: [], leave: [], depth: 4, most: 2_000, files: false, connection: null, read: 'plain', waitsFor: null, leavesOut: null, places: [] }
const source = (more: Partial<WebsiteSource> = {}): WebsiteSource => ({ id: 's1', kind: 'website', title: 'Help', repeats: '0 2 * * *', website: WEBSITE, system: null, closed: [], open: null, last: null, pausedAt: null, pausedBy: null, failures: 0, ...more }) as WebsiteSource
const written = (more: Partial<WrittenSource> = {}): WrittenSource => ({ ...newSource(en), start: 'help.example.test', ...more })
const wrong = (more: Partial<WrittenSource>, isNew = true) => wrongSource(written(more), { isNew })

describe('when a site is read again', () => {
  test('is said in words, in both languages', () => {
    const all = [...REPEATS, '30 6 * * *', '15 7 * * 1-5', '5 14 * * 7', '20 * * * *', '0 */6 * * *', '0 2 1 1 *', '0 2 1 * 1']
    expect(all.map((cron) => repeatText(en, cron))).toEqual([
      'Every hour', 'Every night at 02:00', 'Every Monday at 02:00', 'On the first of a month at 02:00', 'Only when somebody asks', 'Every day at 06:30', 'Monday to Friday at 07:15', 'Every Sunday at 14:05', 'Every hour',
      'By the schedule 0 */6 * * *', 'By the schedule 0 2 1 1 *', 'By the schedule 0 2 1 * 1',
    ])
    expect(all.slice(0, 8).map((cron) => repeatText(de, cron))).toEqual([
      'Jede Stunde', 'Jede Nacht um 02:00', 'Jeden Montag um 02:00', 'Am Ersten des Monats um 02:00', 'Nur auf Wunsch', 'Jeden Tag um 06:30', 'Montag bis Freitag um 07:15', 'Jeden Sonntag um 14:05',
    ])
  })
  test('each day and time comes back as it was written', () => {
    for (const day of DAYS) for (const time of ['00:00', '02:00', '09:05', '23:59']) expect([day, dayAndTime(cronOf(day, time)!)]).toEqual([day, { day, time }])
    for (const time of ['', '24:00', '7:00', '12:60', '12', 'noon']) expect([time, cronOf('*', time)]).toEqual([time, null])
  })
})

describe('the pages that a source takes', () => {
  test('are one line that is read as it is written, in both languages', () => {
    for (const texts of [en, de]) {
      for (const one of [{ take: [], leave: [] }, { take: ['/guides/*'], leave: ['/guides/old/*'] }, { take: [], leave: ['/a', '/b,c/*'] }, { take: ['/x;v=1,2/*', 'https://help.example.test/de/*', '*/print'], leave: ['*.pdf'] }]) expect(takenOf(takenText(texts, one))).toEqual(one)
    }
    expect([takenText(en, { take: ['/guides/*'], leave: ['/guides/old/*'] }), takenText(de, { take: ['/guides/*'], leave: ['/guides/old/*'] })]).toEqual(['/guides/*, not /guides/old/*', '/guides/*, nicht /guides/old/*'])
  })
  test('can be written as people are used to', () => {
    const wanted = { take: ['/guides/*', '/prices'], leave: ['/guides/old/*'] }
    for (const text of ['/guides/*, /prices, not /guides/old/*', '/guides/* /prices -/guides/old/*', '/guides/*;/prices;!/guides/old/*', ' /guides/*,/prices,\nwithout   /guides/old/* ,', '/guides/*\n/prices\nOhne /guides/old/*', '/guides/* except /guides/old/* /prices /prices']) {
      expect([text, takenOf(text)]).toEqual([text, wanted])
    }
  })
  test('are refused when they are no pages', () => {
    for (const taken of ['guides', '/a, prices', 'not', '/a not', 'ftp://x/*', 'https://help.example.test', `/${'x'.repeat(500)}`]) expect([taken, wrong({ taken }).taken]).toEqual([taken, 'bases.sources.wrong.pages'])
    expect(wrong({ taken: Array.from({ length: 51 }, (_, index) => `/p${index}`).join(' ') }).taken).toBe('bases.sources.wrong.patterns')
    expect(wrong({ taken: Array.from({ length: 50 }, (_, index) => `/p${index}, not /q${index}`).join(', ') })).toEqual({})
  })
})

describe('what somebody writes about a site', () => {
  test('an address needs no "https://"', () => {
    const all: Array<[string, string | null]> = [
      ['help.example.test', 'https://help.example.test/'], ['http://help.example.test/a?b=1', 'http://help.example.test/a?b=1'], ['help.example.test:8443/start', 'https://help.example.test:8443/start'], ['localhost:4166', 'https://localhost:4166/'], ['127.0.0.1/x', 'https://127.0.0.1/x'],
      ['bücher.example.test', 'https://xn--bcher-kva.example.test/'], ['help', null], ['help me', null], ['mailto:adam@acme.test', null], ['ftp://files.example.test/', null], ['file:///etc/passwd', null], ['https://adam:secret@help.example.test/', null], ['javascript:alert(1)', null], [`help.example.test/${'x'.repeat(1_000)}`, null],
    ]
    for (const [text, address] of all) expect([text, addressIn(text)]).toEqual([text, address])
  })
  test('each field says what is wrong with it', () => {
    expect(wrong({})).toEqual({})
    expect([wrong({ start: ' \n ' }).start, wrong({ start: 'help.example.test\nnothing' }).start, wrong({ start: Array.from({ length: 11 }, (_, index) => `a${index}.example.test`).join('\n') }).start]).toEqual(['bases.sources.wrong.none', 'bases.sources.wrong.address', 'bases.sources.wrong.starts'])
    expect([wrong({ title: ' ' }, false).title, wrong({ title: '' }, true).title, wrong({ repeats: '' }).repeats, wrong({ repeats: null }).repeats]).toEqual(['bases.sources.wrong.title', undefined, 'bases.sources.wrong.time', undefined])
    for (const depth of ['', '-1', '21', '1.5', 'four']) expect([depth, wrong({ depth })]).toEqual([depth, { depth: 'bases.sources.wrong.depth' }])
    for (const most of ['', '0', '10,001', '1e3']) expect([most, wrong({ most })]).toEqual([most, { most: 'bases.sources.wrong.most' }])
    for (const [depth, most] of [['0', '1'], ['20', '10,000'], [' 4 ', '10.000']] as const) expect(wrong({ depth, most })).toEqual({})
  })
  test('a number can have the signs of either language', () => {
    for (const most of ['2,000', '2.000', '2 000', '2’000', '2000']) expect([most, wrong({ most })]).toEqual([most, {}])
    for (const most of ['12,34', '0.500', '2,00']) expect([most, wrong({ most })]).toEqual([most, { most: 'bases.sources.wrong.most' }])
  })
  test('what is not another one is not sent, and only other pages are read at once', () => {
    const before = source({ website: { ...WEBSITE, take: ['/guides/*'], leave: ['/guides/old/*'] } })
    for (const texts of [en, de]) expect(changedSource(before, writtenOf(texts, before))).toBeNull()
    const now = (more: Partial<WrittenSource>) => changedSource(before, { ...writtenOf(en, before), ...more })
    expect([now({ title: ' Help pages ' }), now({ repeats: null }), now({ taken: '/guides/*', most: '50' }), now({ connection: 'help-members', files: true })]).toEqual([
      { title: 'Help pages' }, { repeats: null }, { website: { leave: [], most: 50 } }, { website: { files: true, connection: 'help-members' } },
    ])
    expect([null, now({ title: 'x' }), now({ repeats: null }), now({ depth: '1' })].map(readsAnew)).toEqual([false, false, false, true])
    expect(givenOf(written({ start: 'help.example.test\n\n help.example.test \nwww.example.test' })).website.start).toEqual(['help.example.test', 'www.example.test'])
  })
})

describe('how a source stands', () => {
  const now = Date.parse('2026-12-28T10:00:00Z')
  const reading = (more: object) => ({ number: 1, state: 'done', begunAt: '2026-12-28T08:30:00Z', endedAt: '2026-12-28T08:40:00Z', restsUntil: null, asked: 9, known: 9, marked: 0, why: null, aboutWhy: null, message: null, pages: null, ...more }) as unknown as NonNullable<Source['open']>
  const said = (texts: typeof en, more: Partial<WebsiteSource>) => stateOfSource(texts, source(more), now, 'Europe/Berlin').text

  test('is one short sentence, in both languages', () => {
    const all: Array<[Partial<WebsiteSource>, string, string]> = [
      [{}, 'Not read yet', 'Noch nicht gelesen'],
      [{ last: reading({}) }, 'Read today, 09:40', 'Heute, 09:40 gelesen'],
      [{ last: reading({ endedAt: '2026-12-27T08:40:00Z' }) }, 'Read yesterday', 'Gestern gelesen'],
      [{ last: reading({ state: 'in_part' }) }, 'Read in part today, 09:40', 'Heute, 09:40 zum Teil gelesen'],
      [{ last: reading({ state: 'failed' }) }, 'Not read today, 09:40', 'Heute, 09:40 nicht gelesen'],
      [{ last: reading({ state: 'stopped', endedAt: '2026-12-19T08:40:00Z' }) }, 'Stopped 19 Dec', '19. Dez. abgebrochen'],
      [{ open: reading({ state: 'open', asked: 0, known: 1 }) }, 'Reading begins', 'Das Lesen beginnt'],
      [{ open: reading({ state: 'open', asked: 12, known: 1_240 }), last: reading({}) }, 'Being read: 12 of 1,240 so far', 'Wird gelesen: 12 von bisher 1.240'],
      [{ open: reading({ state: 'open', restsUntil: '2026-12-28T10:05:00Z' }) }, 'Rests until 28 December 2026 at 11:05', 'Pause bis 28. Dezember 2026 um 11:05'],
      [{ pausedAt: '2026-12-28T09:00:00Z', pausedBy: { kind: 'user', id: 'u1', name: 'Adam Admin' }, last: reading({}) } as Partial<WebsiteSource>, 'Paused by Adam Admin', 'Angehalten von Adam Admin'],
    ]
    for (const [more, english, german] of all) expect([said(en, more), said(de, more)]).toEqual([english, german])
  })
  test('a site that was read to its end is not green when nothing of it is there', () => {
    const stands = (pages: object, more: Partial<WebsiteSource> = {}) => {
      const one = source({ documents: 0, last: reading({ pages }), ...more })
      return [whyNothing(one), stateOfSource(en, one, now, 'Europe/Berlin').tone]
    }
    // somebody typed a wrong address, the site answers 404 or its page is broken
    for (const pages of [{ missing: 1 }, { broken: 1 }, { unreadable: 2, left_out: 1 }]) expect([pages, stands(pages)]).toEqual([pages, ['start', 'bad']])
    expect(stateOfSource(de, source({ documents: 0, last: reading({ pages: { missing: 1 } }) }), now, 'Europe/Berlin').text).toBe('Heute, 09:40 nichts gefunden')
    // the pattern fits to no page
    expect(stands({ left_out: 12 })).toEqual(['taken', 'bad'])
    // something is there, also when it waits for the owner's yes; the site closes itself, which stands there already; it is read just now
    for (const pages of [{ new: 3, missing: 1 }, { same: 1 }, { changed: 1, left_out: 4 }, { closed: 1 }, {}]) expect([pages, stands(pages)[0]]).toEqual([pages, null])
    expect(stands({ missing: 1 }, { documents: 4 })).toEqual([null, 'good'])
    expect(stands({ missing: 1 }, { open: reading({ state: 'open', asked: 0, known: 1 }) } as Partial<WebsiteSource>)).toEqual([null, 'info'])
    // an empty folder of SharePoint is no mistake
    expect(stands({ missing: 1 }, { website: null } as unknown as Partial<WebsiteSource>)).toEqual([null, 'good'])
  })
  test('its pills name only what is there', () => {
    expect([countsOf(source()), countsOf(source({ last: reading({ pages: { same: 200 } }) }))]).toEqual([[], []])
    const last = reading({ marked: 1, pages: { new: 2, changed: 6, gone: 1, broken: 1, unreadable: 2, closed: 3, missing: 0, same: 9 } })
    expect(countsOf(source({ last })).map(({ of, count }) => [en.t(`bases.sources.count.${of}`, { count }), de.t(`bases.sources.count.${of}`, { count })])).toEqual([
      ['6 changed', '6 geändert'], ['2 new', '2 neu'], ['1 gone, taken out', '1 verschwunden, entfernt'], ['3 could not be read', '3 nicht lesbar'], ['3 closed by the site, not read', '3 von der Website gesperrt, nicht gelesen'], ['1 with an order to a model?', '1 mit Befehl an ein Modell?'],
    ])
  })
  test('why a reading or a page came to no good end is said in the words of the page', () => {
    const why = (more: object) => [whyOfReading(en, reading(more)), whyOfReading(de, reading(more))]
    expect(why({ why: 'no_answer', aboutWhy: '503' })).toEqual(['The site gave no good answer. It says 503.', 'Die Website hat keine brauchbare Antwort gegeben. Sie meldet 503.'])
    expect(why({ why: 'no_answer', aboutWhy: 'no_host' })[0]).toBe('The site gave no good answer. Nobody knows a site with this name.')
    expect(why({ why: 'busy' })[1]).toBe('Die Website hat immer wieder um eine Pause gebeten.')
    // a word that this page does not know yet, of a newer Runtime
    expect(why({ why: 'tomorrow', message: 'Something new.' })).toEqual(['Something new.', 'Something new.'])
    // a file behind a link has the words of the readers of files
    expect([whyOfPage(en, null), whyOfPage(en, 'scripts'), whyOfPage(de, 'password')]).toEqual([null, 'The page shows its text only to a browser that runs its scripts. There is nothing to read without them.', expect.stringContaining('Passwort')])
  })
  test('a site is named without the stroke at its end', () => {
    expect([siteOf(source()), siteOf(source({ website: { ...WEBSITE, start: ['https://a.example.test/guides/', 'https://b.example.test/'] } }))]).toEqual(['https://help.example.test', 'https://a.example.test/guides'])
  })
})

describe('how the pages are read', () => {
  test('other hosts are hosts, whatever somebody has copied, and an empty field is none', () => {
    const { website } = givenOf(written({ read: 'auto', waitsFor: ' main article ', leavesOut: '  ', places: 'https://cdn.example.test/app.js?v=2\ncdn.example.test\n\ndata.example.test:8443' }))
    expect(website).toMatchObject({ read: 'auto', waitsFor: 'main article', leavesOut: null, places: ['cdn.example.test', 'data.example.test:8443'] })
    expect(changedSource(source({ website: { ...WEBSITE, places: ['cdn.example.test'] } }), { ...writtenOf(en, source()), places: 'https://cdn.example.test/' })).toBeNull()
    for (const places of ['cdn', 'cdn example.test', 'ftp://x.example.test', 'http://', '*.example.test']) expect([places, wrong({ places }).places]).toEqual([places, 'bases.sources.wrong.place'])
    expect(wrong({ places: Array.from({ length: 11 }, (_, n) => `c${n}.example.test`).join('\n') }).places).toBe('bases.sources.wrong.places')
  })

  test('another way reads the site anew, and so does another element', () => {
    for (const more of [{ read: 'browser' }, { waitsFor: 'main' }, { leavesOut: '.cookie' }, { places: 'cdn.example.test' }] as const) {
      const changed = changedSource(source(), { ...writtenOf(en, source()), ...more })
      expect([Object.keys(changed?.website ?? {}), readsAnew(changed)]).toEqual([Object.keys(more), true])
    }
  })

  test('the report says how long it took and why a second way was tried, in both languages', () => {
    expect([tookText(en, { ms: 3_412 }), tookText(de, { ms: 3_412 }), tookText(en, { ms: 20 })]).toEqual(['3.4 s', '3,4 s', '0.1 s'])
    const said = (texts: typeof en, isShort: boolean) => (['empty', 'few', 'awaited', 'route', 'always'] as const).map((why) => secondWayText(texts, { why, words: why === 'empty' ? 0 : 12 }, isShort))
    expect(said(en, true)).toEqual(['Plain: 0 words', 'Plain: 12 words', 'The awaited element was not there', 'Address behind #/', null])
    expect(said(en, false).slice(0, 2)).toEqual(['Plain gave 0 words', 'Plain gave 12 words'])
    expect(said(de, true)).toEqual(['Einfach: 0 Wörter', 'Einfach: 12 Wörter', 'Das erwartete Element war nicht da', 'Adresse hinter #/', null])
    expect(secondWayText(en, {})).toBeNull()
  })

  test('a reading without a browser says what is missing', () => {
    expect(whyOfReading(en, { why: 'no_browser', aboutWhy: 'no_readers', message: null })).toBe('There was no browser in which its pages could be opened. The service of the sealed boxes runs no browsers that read websites. Whoever runs it sets browser.readers in its settings.')
    expect(whyOfReading(en, { why: 'no_browser', aboutWhy: null, message: null })).toBe('There was no browser in which its pages could be opened.')
  })
})
