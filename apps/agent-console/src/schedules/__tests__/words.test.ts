/** What the page says of the times of a schedule and of what became of them, in both languages, and what its address asks for. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { askedOf, listQuery, NOTHING, pathTo } from '../asked.ts'
import { soon } from '../pages/use-soon.ts'
import { settingWords } from '../setting-words.ts'
import { leaveOutWords } from '../when.ts'
import { dayTime, took } from '../clock.ts'
import { catchUpWords, endedWords, messageKey, nameOf, type Start, toneOf, whyWords, wrongWords } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
/** Intl puts spaces into numbers and dates at which no line breaks. */
const plain = (text: string): string => text.replaceAll(/[\u00A0\u202F]/g, ' ')
const NOW = Date.parse('2026-12-28T10:00:00Z')
const run = (state: NonNullable<Start['run']>['state'], made = 0): Start['run'] => ({ id: 'r1', state, startedAt: null, endedAt: null, error: null, made })
const start = (part: Partial<Start>): Start => ({ id: 's1', plannedAt: '2026-12-28T06:00:00.000Z', at: '2026-12-28T06:00:01.000Z', outcome: 'started', why: null, times: 1, by: null, isLate: false, run: null, calls: [], series: null, ...part })

test('a time by the clock of its zone, with the word for a day that is near', () => {
  const say = (at: string, zone = 'Europe/Berlin') => [en, de].map((texts) => plain(dayTime(texts, at, NOW, zone)))
  expect(say('2026-12-28T06:00:00Z')).toEqual(['Today, 07:00', 'Heute, 07:00'])
  expect(say('2026-12-29T06:00:00Z')).toEqual(['Tomorrow, 07:00', 'Morgen, 07:00'])
  expect(say('2026-12-27T06:00:00Z')).toEqual(['Yesterday, 07:00', 'Gestern, 07:00'])
  expect(say('2026-12-31T06:00:00Z')).toEqual(['31 Dec, 07:00', '31. Dez., 07:00'])
  // of another year with the year
  expect(say('2027-01-01T05:00:00Z')).toEqual(['1 Jan 2027, 06:00', '1. Jan. 2027, 06:00'])
  // it is tomorrow in Tokyo already
  expect(say('2026-12-28T16:00:00Z', 'Asia/Tokyo')).toEqual(['Tomorrow, 01:00', 'Morgen, 01:00'])
})

test('how long something took, in one part', () => {
  const from = '2026-12-28T06:00:00Z'
  const after = (seconds: number) => plain(took(en, from, new Date(Date.parse(from) + seconds * 1000).toISOString()))
  expect([0, 1, 41, 180, 5400, 7200, 200_000].map(after)).toEqual(['0 secs', '1 sec', '41 secs', '3 mins', '2 hrs', '2 hrs', '2 days'])
  // the clock of another machine can be behind
  expect(after(-5)).toBe('0 secs')
})

test('what became of a time, why, and its color', () => {
  const cases: ReadonlyArray<readonly [Partial<Start>, string, string, string | null]> = [
    [{ run: run('done') }, 'good', 'Done', null],
    [{ run: run('done', 41) }, 'good', 'Done, 41 runs', null],
    [{ run: run('running') }, 'waiting', 'Under way', null],
    [{ run: run('failed') }, 'bad', 'Failed', null],
    [{ outcome: 'left_out', why: 'running' }, 'plain', 'Left out: the last one still ran', null],
    [{ outcome: 'missed', why: 'late' }, 'bad', 'Missed', en.t('schedules.why.late.one')],
    [{ outcome: 'missed', why: 'late', times: 3 }, 'bad', '3 starts missed until then', en.t('schedules.why.late')],
    [{ outcome: 'missed', why: 'too_many', times: 9 }, 'bad', '9 starts missed until then', en.t('schedules.why.too_many')],
    [{ outcome: 'refused', why: 'something_new' }, 'bad', en.t('schedules.ended.refused'), en.t('schedules.why.refused')],
    [{ outcome: 'joined', run: run('done') }, 'good', 'Done', en.t('schedules.why.joined')],
    // its run is deleted with everything of its case
    [{ outcome: 'started', run: null }, 'plain', en.t('schedules.ended.gone'), null],
  ]
  for (const [part, tone, words, why] of cases) expect([toneOf(start(part)), endedWords(en, start(part)), whyWords(en, start(part))]).toEqual([tone as never, words, why])
  expect(endedWords(de, start({ run: run('done', 1) }))).toBe('Fertig, ein Lauf')
})

test('the days on which it does not start, and what becomes of missed ones', () => {
  expect(leaveOutWords(en, null)).toEqual([])
  expect(leaveOutWords(en, { holidays: 'de-be', place: { en: 'Germany, Berlin', de: 'Deutschland, Berlin' }, days: ['2026-12-24'] })).toEqual(['not on public holidays of Germany, Berlin', en.t('schedules.not.days', { count: 1 })])
  expect(leaveOutWords(de, { holidays: 'de-be', place: { en: 'Germany, Berlin', de: 'Deutschland, Berlin' } })[0]).toContain('Deutschland, Berlin')
  // a place that this version does not know any more has its code
  expect(leaveOutWords(en, { holidays: 'xx-yy' })).toEqual(['not on public holidays of xx-yy'])
  expect([catchUpWords(en, 'none'), catchUpWords(en, 'last'), catchUpWords(en, { all: 1 }), catchUpWords(en, { all: 7 })]).toEqual(['None is made up for', 'The last missed start is made up for', 'One missed start is made up for', 'Up to 7 missed starts are made up for'])
})

test('its name is its title, or that of its workflow, and never something that nobody sees', () => {
  expect(nameOf({ title: 'Letters', workflowTitle: 'Refund', workflow: 'refund' })).toBe('Letters')
  expect(nameOf({ title: null, workflowTitle: 'Refund', workflow: 'refund' })).toBe('Refund')
  expect(nameOf({ title: null, workflowTitle: null, workflow: 'refund' })).toBe('refund')
  expect(nameOf({ title: 'a\u202Eb', workflowTitle: null, workflow: 'x' })).not.toContain('\u202E')
})

test('the page has words of its own for what the Runtime says about a field', () => {
  expect(['is missing', 'The field "letterId" is missing.', 'No day has this time.', 'Every day with this time is left out, so nothing would ever start.', 'No active release of this area has this workflow.', 'This workflow has to begin with a file, and the clock has none to give.', 'something new'].map(messageKey)).toEqual(['starts.field.missing', 'starts.field.missing', 'schedules.wrong.never', 'schedules.wrong.allOut', 'schedules.wrong.gone', 'schedules.form.whyNot.needs_file', null])
})

test('the address says what is open and what somebody looks for, and nothing that nobody knows', () => {
  const read = (query: string) => askedOf(new URLSearchParams(query))
  expect(read('')).toEqual(NOTHING)
  expect(read('open=refunds.refund.nightly&new=yes&search=%20old%20&state=paused&after=x')).toEqual({ open: { kind: 'schedule', schedule: 'refunds.refund.nightly' }, search: 'old', state: 'paused', after: 'x' })
  expect([read('new=call').open, pathTo('sales', { open: { kind: 'new', isCall: true } }), read('state=no_connection').state]).toEqual([{ kind: 'new', isCall: true }, 'areas/sales/starts/clock?new=call', 'no_connection'])
  expect(read(`new=yes&state=nonsense&search=${'a'.repeat(500)}`)).toEqual({ open: { kind: 'new' }, search: 'a'.repeat(200), state: '', after: '' })
  const all = read('open=a.b.c&search=x%26y&state=gone&after=n')
  expect(askedOf(new URLSearchParams(pathTo('finance', all).split('?')[1]))).toEqual(all)
  expect(pathTo('finance')).toBe('areas/finance/starts/clock')
  expect(listQuery(NOTHING)).toEqual({ limit: 50 })
  expect(listQuery(all)).toEqual({ search: 'x&y', state: 'gone', after: 'n', limit: 50 })
})

test('the page asks more often while a run is at work or a time is about to come, and not for one that waits for a person', () => {
  const at = (ms: number) => new Date(NOW + ms).toISOString()
  const one = (part: object) => soon([{ state: 'on', nextAt: at(3_600_000), last: null, ...part }], NOW)
  expect([one({}), one({ nextAt: at(20_000) }), one({ nextAt: at(-10_000) }), one({ nextAt: at(20_000), state: 'stopped' }), one({ nextAt: null }), one({ last: start({ run: run('running') }) }), one({ last: start({ run: run('waiting') }) }), soon([], NOW)]).toEqual([30_000, 5000, 5000, 30_000, 30_000, 5000, 30_000, 30_000])
  // one that began a moment ago may only wait for its next attempt
  expect(one({ last: start({ at: at(-20_000), run: run('waiting') }) })).toBe(5000)
})

test('whoever has to agree to a change reads the setting in words', () => {
  const whole = { title: 'Letters\u202E', at: ['0 7 * * 1-5'], timeZone: 'Europe/Berlin', leaveOut: { holidays: 'de-be', days: ['2026-12-31'] }, input: { order: { time: 'day' } } }
  expect(settingWords(en, whole)).toBe('Letters[U+202E]: Every working day at 07:00, Berlin, not on public holidays of Germany (DE-BE), not on one day of its own')
  expect(settingWords(de, { at: ['30 2 * * *'], leaveOut: { holidays: 'at' } })).toBe('Jeden Tag um 02:30, nicht an Feiertagen: Österreich')
  // a text that no form can show stays one
  expect(settingWords(en, { at: ['0 7 24 12 *', '5 5 5 5 *'] })).toBe('0 7 24 12 *; 5 5 5 5 *')
  // that it is tried again when it fails is a change to agree to as well
  expect(settingWords(en, { ...whole, tryAgain: { times: 3, pause: '30m', longer: true, notAfter: '06:00' } })).toEndWith('days of its own; tried again up to 3 times when it fails, first after 30 minutes, then later each time, not after 06:00, when a system was away or the time was up'.slice(13))
  expect(settingWords(en, { tryAgain: { times: 1, pause: '1h', begins: 'from_start', tellEach: true, errors: ['any'] } })).toBe('tried again once when it fails, 1 hour later, after any failure but a refusal, from the beginning, the operators hear of each try')
  expect(settingWords(de, { tryAgain: { times: 0 } })).toBe('bei einem Fehler nicht noch einmal versucht')
  for (const tryAgain of [7, 'often', {}, { times: 'often' }, { times: 3, errors: 7 }, { times: 3, errors: ['bad_weather'] }, { times: 3, begins: 'tomorrow' }]) expect(settingWords(en, { tryAgain })).toBeNull()
  // what a newer version may write
  expect(settingWords(en, { at: 7, title: 7, leaveOut: { holidays: 7, days: 7 } })).toBeNull()
  for (const value of [null, { catchUp: 'none' }, { leaveOut: null }]) expect(settingWords(en, value)).toBeNull()
})

test('why nothing would start at the next time', () => {
  const say = (wrong: Parameters<typeof wrongWords>[1]) => [en, de].map((texts) => wrongWords(texts, wrong))
  expect(say({ what: 'missing', field: 'customer.id' })).toEqual(['customer.id is missing', 'customer.id fehlt'])
  expect(say({ what: 'other', field: 'customer.id' })).toEqual(['customer.id does not fit', 'customer.id passt nicht'])
  expect(say({ what: 'other', field: null })).toEqual(['what it begins with does not fit the workflow', 'das, womit er beginnt, passt nicht zum Ablauf'])
})
