/** What the pages say about alerts, in both languages, and in the time zone of the area. */
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { againWords, between, foundMore, foundTitle, lasting, type Message, placeOf, reachedOf, type Rule, shortAbout, stateOfTold, tellWords, type Told, type Way, type When, whenIn, whenMore, whenTitle } from '../words.ts'
import { whyWords } from '../shared.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
/** Intl puts spaces into numbers and dates at which no line breaks. */
const plain = (text: string): string => text.replaceAll(/[\u00A0\u202F]/g, ' ')
const VIENNA = 'Europe/Vienna'
const NOW = Date.parse('2026-12-28T10:00:00Z')

const RULE: Rule = { when: { kind: 'connection_away' }, forMinutes: 0, tell: [], againMinutes: 240, on: true }
const rule = (when: When, more: Partial<Rule> = {}): Rule => ({ ...RULE, when, ...more })
const both = (one: Rule, titles = {}): string[] => [en, de].map((texts) => plain([whenTitle(texts, one.when), whenMore(texts, one, titles)].filter((text) => text !== '').join(' | ')))

test('a time in its two largest parts', () => {
  expect([30, 60, 90, 600, 3600, 5400, 86_400, 97_200, 86_460, 172_800, 0].map((seconds) => lasting(en, seconds))).toEqual([
    '30 seconds', '1 minute', '1 minute 30 seconds', '10 minutes', '1 hour', '1 hour 30 minutes', '1 day', '1 day 3 hours', '1 day', '2 days', '0 seconds',
  ])
  expect([lasting(de, 97_200), lasting(de, 172_800)]).toEqual(['1 Tag 3 Stunden', '2 Tage'])
  const from = (minutes: number, texts = en) => between(texts, '2026-12-28T08:00:00Z', new Date(Date.parse('2026-12-28T08:00:00Z') + minutes * 60_000).toISOString())
  expect([0.03, 40.3, 90, 91, 778, 2160, 2161, 100_000].map((minutes) => from(minutes))).toEqual(['1\u00a0min', '40\u00a0min', '90\u00a0min', '2\u00a0hr', '13\u00a0hr', '36\u00a0hr', '2\u00a0days', '69\u00a0days'])
  expect([40, 778, 4320].map((minutes) => from(minutes, de))).toEqual(['40\u00a0Min.', '13\u00a0Std.', '3\u00a0Tg.'])
})

test('what each kind asks, in one sentence and what stands below it', () => {
  expect(both(rule({ kind: 'runs_failed', percent: 5, withinMinutes: 60, atLeast: 3 }))).toEqual(['More than 5 % of runs fail | within 1 hour · at least 3 runs', 'Mehr als 5 % der Läufe schlagen fehl | Zeitraum 1 Stunde · mindestens 3 Läufe'])
  expect(both(rule({ kind: 'runs_failed', percent: 2.5, withinMinutes: 30, atLeast: 1, package: 'refunds', agent: 'clerk' }), { package: 'Refunds', agent: 'Clerk' })).toEqual([
    'More than 2.5 % of runs fail | Agent Clerk of Refunds · within 30 minutes', 'Mehr als 2,5 % der Läufe schlagen fehl | Agent Clerk von Refunds · Zeitraum 30 Minuten',
  ])
  expect(both(rule({ kind: 'run_slow', seconds: 30, package: 'refunds' }))[0]).toBe('A run takes longer than 30 seconds | Package refunds')
  expect(both(rule({ kind: 'cost', usd: '50.00', per: 'day' }))).toEqual(['Models cost more than USD 50.00 a day', 'Modelle kosten mehr als 50,00 USD am Tag'])
  expect(both(rule({ kind: 'cost', usd: '1000', per: 'month' }))[0]).toBe('Models cost more than USD 1,000.00 a month')
  expect(both(rule({ kind: 'budget', percent: 80 }))).toEqual(['A budget is at 80 %', 'Ein Budget ist zu 80 % verbraucht'])
  expect(both(rule({ kind: 'budget', percent: 80, budget: 'help-desk-day' }))[0]).toBe('The budget “help-desk-day” is at 80 %')
  expect(both(rule({ kind: 'score', under: 4 }))).toEqual(['The score of an agent falls under 4.0', 'Die Wertung eines Agenten fällt unter 4,0'])
  expect(both(rule({ kind: 'connection_away' }, { forMinutes: 10 }))).toEqual(['A connection does not answer | for 10 minutes', 'Eine Verbindung antwortet nicht | 10 Minuten lang'])
  expect(both(rule({ kind: 'connection_away', connection: 'orders-old' }, { forMinutes: 10 }))[0]).toBe('orders-old does not answer | for 10 minutes')
  expect(both(rule({ kind: 'model_away' }, { forMinutes: 5 }))).toEqual(['A model does not answer | for 5 minutes', 'Ein Modell antwortet nicht | 5 Minuten lang'])
  expect(both(rule({ kind: 'approval_waits' }, { forMinutes: 1440 }))).toEqual(['An approval waits | longer than 1 day', 'Eine Genehmigung wartet | länger als 1 Tag'])
  expect(both(rule({ kind: 'approval_waits', role: 'approver' }, { forMinutes: 90 }))[0]).toBe('An approval for Approver waits | longer than 1 hour 30 minutes')
  expect(both(rule({ kind: 'schedule_late' }, { forMinutes: 15 }))).toEqual(['A schedule did not start its run | 15 minutes late', 'Ein Zeitplan hat seinen Lauf nicht gestartet | 15 Minuten zu spät'])
  expect(both(rule({ kind: 'queue_long', runs: 100 }, { forMinutes: 15 }))[0]).toBe('More than 100 runs wait for their turn | for 15 minutes')
  expect(both(rule({ kind: 'ends_soon', days: 14 }))).toEqual(['A certificate, a secret, a key or a model ends soon | 14 days before', 'Ein Zertifikat, ein Geheimnis, ein Schlüssel oder ein Modell endet bald | 14 Tage vorher'])
  expect(both(rule({ kind: 'action_unknown' }, { forMinutes: 10 }))[0]).toBe('Nobody can say whether an action happened | for 10 minutes')
  expect(both(rule({ kind: 'danger_reported' }))).toEqual(['A letter tells of a danger, or of data in the wrong hands', 'Ein Brief berichtet von einer Gefahr oder von Daten in falschen Händen'])
  expect(both(rule({ kind: 'came_back' }))).toEqual(['A mail of an agent came back as undeliverable', 'Eine E-Mail eines Agenten kam als unzustellbar zurück'])
  expect(both(rule({ kind: 'request_due', days: 7 }))).toEqual(['A person waits for an answer about their data | 7 days before', 'Eine Person wartet auf eine Antwort zu ihren Daten | 7 Tage vorher'])
  expect(both(rule({ kind: 'model_changed' }))).toEqual(['Another model answers behind the same name', 'Hinter demselben Namen antwortet ein anderes Modell'])
  expect(both(rule({ kind: 'tries_over' }))).toEqual(['A run failed at its last try', 'Ein Lauf ist beim letzten Versuch fehlgeschlagen'])
  expect(both(rule({ kind: 'schedule_late' }, { forMinutes: 15, quiet: { from: '22:00', to: '07:00', weekends: true } }))[0]).toBe('A schedule did not start its run | 15 minutes late · quiet from 22:00 to 07:00 · quiet on Saturday and Sunday')
})

test('whom it tells, and which way waits until the one before it does not work', () => {
  const ways: Way[] = [
    { by: 'teams', name: 'Finance agents' },
    { by: 'slack', name: '#on-call', onlyIfFailed: true },
    { by: 'webhook', address: 'https://oncall.acme.test/hook/with/a/long/path' },
    { by: 'email', owner: true, group: true, roles: ['operator', 'finance-lead'], people: ['a@acme.test', 'b@acme.test', 'c@acme.test'] },
  ]
  expect(tellWords(en, ways)).toEqual(['Teams “Finance agents”', 'if that does not work: Slack “#on-call”', 'Webhook to oncall.acme.test', 'Email to the owner of the agent, whoever may decide, Operator, finance-lead, a@acme.test, b@acme.test, and 1 more'])
  expect(tellWords(de, [{ by: 'email', roles: ['administrator'] }])).toEqual(['E-Mail an Verwaltung'])
  expect([againWords(en, null), againWords(en, 240), againWords(de, 1440)]).toEqual(['Never again until it is over', 'Again after 4 hours, if nobody took it', 'Erneut, wenn 1 Tag lang niemand übernimmt'])
})

const told = (when: When, about: Record<string, string>, found: Record<string, unknown>, more: Partial<Told> = {}): Told => ({
  id: 't1', alert: 'one', about, titles: {}, asked: { when: when as unknown as Record<string, unknown>, forMinutes: 0 }, found, since: '2026-12-28T07:31:00Z', openedAt: '2026-12-28T07:41:00Z', taken: null, overAt: null, overWhy: null, againAt: null, messages: [], ...more,
})

afterEach(() => { setSystemTime() })

test('what was wrong, with its number and never with a text of a case', () => {
  // a day of this year is named without it
  setSystemTime(new Date('2027-01-02T10:00:00Z'))
  const say = (one: Told): string[] => [en, de].map((texts) => plain(foundTitle(texts, one, VIENNA)))
  expect(say(told({ kind: 'runs_failed', percent: 5, withinMinutes: 60, atLeast: 3 }, {}, { percent: 6.1, failed: 4, ended: 66 }))).toEqual(['6.1 % of the runs failed', '6,1 % der Läufe sind fehlgeschlagen'])
  expect(say(told({ kind: 'runs_failed', percent: 5, package: 'refunds' }, { package: 'refunds' }, { percent: 6.1 }, { titles: { package: 'Refunds' } }))[0]).toBe('Package Refunds: 6.1 % of the runs failed')
  expect(say(told({ kind: 'run_slow', seconds: 30 }, { package: 'refunds', workflow: 'refund' }, { runs: 1, slowestSeconds: 95 }))[0]).toBe('1 run of refund takes longer than 30 seconds')
  expect(say(told({ kind: 'run_slow', seconds: 30 }, { package: 'refunds', workflow: 'refund' }, { runs: 7, slowestSeconds: 95 }, { titles: { workflow: 'Refund a customer' } }))[0]).toBe('7 runs of Refund a customer take longer than 30 seconds')
  expect(say(told({ kind: 'cost', usd: '50', per: 'day' }, { package: 'refunds', agent: 'clerk' }, { usd: '61.20' }))[0]).toBe('Agent clerk of refunds: Models have cost USD 61.20 on this day')
  expect(say(told({ kind: 'budget', percent: 80 }, { budget: 'area-day' }, { percent: 84, until: '2026-12-28T23:00:00Z' }))[0]).toBe('The budget “area-day” is at 84 %')
  const USED_UP = { percent: 107, until: '2026-12-28T23:00:00Z', atEnd: 'wait' }
  expect(say(told({ kind: 'budget', percent: 80 }, { budget: 'area-day' }, USED_UP))).toEqual(['The budget “area-day” is used up, at 107 %', 'Das Budget „area-day“ ist aufgebraucht, zu 107 %'])
  // of a budget for each person, one of them has nothing left
  expect(say(told({ kind: 'budget', percent: 80 }, { budget: 'each-day' }, { ...USED_UP, subjects: 1 }))[0]).toBe('The budget “each-day” is at 107 %')
  expect(foundMore(en, told({ kind: 'budget', percent: 80 }, { budget: 'area-day' }, USED_UP), VIENNA, Date.parse('2026-12-28T10:00:00Z')).map(({ name, text }) => [en.t(name), text])[0]).toEqual(['At the limit', 'Wait until there is room'])
  expect(say(told({ kind: 'score', under: 4 }, { package: 'refunds', agent: 'clerk' }, { score: 3.8, judged: 40 }))).toEqual(['Agent clerk of refunds: the score is 3.8', 'Agent clerk von refunds: Die Wertung ist 3,8'])
  // the page Quality has the average of a week, so it says of which days this one is. An alert of before has none
  expect(say(told({ kind: 'score', under: 4 }, { package: 'refunds', agent: 'clerk' }, { score: 3, judged: 52, days: 3 }))).toEqual(['Agent clerk of refunds: the score of the last 3 days is 3.0', 'Agent clerk von refunds: Die Wertung der letzten 3 Tage ist 3,0'])
  expect(say(told({ kind: 'connection_away' }, { connection: 'orders-old' }, { refused: false }))[0]).toBe('orders-old does not answer')
  expect(say(told({ kind: 'connection_away' }, { connection: 'orders-old' }, { refused: true }))[0]).toBe('orders-old does not take our sign-in')
  const ofModel = (reason: string) => say(told({ kind: 'model_away' }, { connection: 'main', model: 'large' }, { reason }))
  expect(['away', 'slow', 'limit', 'refused', 'gone', 'a word of a later version'].map((reason) => ofModel(reason)[0])).toEqual([
    'large does not answer', 'large is too slow', 'large takes no more requests for now', 'large does not take our key', 'large is not there any more', 'large does not answer',
  ])
  expect(ofModel('refused')[1]).toBe('large nimmt unseren Schlüssel nicht an')
  const changed = told({ kind: 'model_changed' }, { connection: 'main', model: 'large', version: 'large-2026-12-01' }, { before: 'large-2026-08-01' })
  expect(say(changed)).toEqual(['Another model answers behind the name large: large-2026-12-01', 'Hinter dem Namen large antwortet ein anderes Modell: large-2026-12-01'])
  expect(foundMore(en, changed, VIENNA, NOW)).toEqual([{ name: 'alerts.fact.before', text: 'large-2026-08-01' }])
  expect(say(told({ kind: 'approval_waits' }, { role: 'finance-lead' }, { waiting: 1, oldest: '2026-12-27T07:41:00Z' }))[0]).toBe('1 approval for finance-lead waits')
  expect(say(told({ kind: 'schedule_late' }, { schedule: 'nightly' }, { due: '2026-12-28T07:00:00Z' }))[0]).toBe('The schedule nightly did not start its run')
  expect(say(told({ kind: 'queue_long', runs: 100 }, {}, { runs: 1240 }))).toEqual(['1,240 runs wait for their turn', '1.240 Läufe warten, bis sie an der Reihe sind'])
  expect(say(told({ kind: 'action_unknown' }, {}, { actions: 2 }))[0]).toBe('Nobody can say whether 2 actions happened')
  expect(both(rule({ kind: 'promise_due', days: 1 }))).toEqual(['Nobody has what is promised or wanted by a day | 1 day before', 'Niemand kümmert sich um eine Zusage oder Frist | 1 Tag vorher'])
  const promised = (day: string, promises: number) => told({ kind: 'promise_due', days: 1 }, { due: day }, { promises })
  expect(say(promised('2027-01-02', 1))).toEqual(['A promise of agents wants to be kept by 2 Jan, and nobody has it', 'Eine Zusage von Agenten ist bis 2. Jan. einzuhalten, und niemand kümmert sich darum'])
  expect(say(promised('2026-12-20', 3))).toEqual(['3 promises of agents should have been kept by 20 Dec 2026, and nobody has them', '3 Zusagen von Agenten waren bis 20.12.2026 einzuhalten, und niemand kümmert sich darum'])
  const wanted = (day: string, promises: number) => told({ kind: 'promise_due', days: 1 }, { due: day, of: 'them' }, { promises })
  expect(say(wanted('2027-01-02', 1))).toEqual(['Something is wanted by 2 Jan, and nothing was done for it yet', 'Etwas wird bis 2. Jan. verlangt, und dafür ist noch nichts geschehen'])
  expect(say(wanted('2026-12-20', 3))).toEqual(['3 things were wanted by 20 Dec 2026, and nothing was done for them', '3 Dinge wurden bis 20.12.2026 verlangt, und dafür ist nichts geschehen'])
  expect([placeOf(promised('2027-01-02', 1))?.parts, shortAbout({ due: '2027-01-02' })]).toEqual([['promises'], '2027-01-02'])
  const danger = (says: string, about: Record<string, string> = { report: 'r-1' }) => told({ kind: 'danger_reported' }, about, { says, came: '2026-12-20' })
  expect(say(danger('hurt'))).toEqual(['A letter of 20 Dec 2026 may say that somebody was hurt, and nobody looks after it yet', 'In einem Brief vom 20.12.2026 steht vielleicht, dass jemand verletzt wurde, und noch kümmert sich niemand darum'])
  for (const one of ['gas', 'fire', 'shock', 'could', 'data']) for (const words of say(danger(one))) expect(words, one).toMatch(/A letter of 20 Dec 2026 may say that |In einem Brief vom 20\.12\.2026 steht vielleicht, dass /u)
  // a kind that a newer Runtime knows
  expect(say(danger('flood'))).toEqual(['flood', 'flood'])
  expect([placeOf(danger('hurt'))?.parts, placeOf(danger('hurt', { several: '3' }))?.parts, foundMore(en, danger('hurt'), VIENNA, NOW)]).toEqual([['danger', 'r-1'], ['danger'], []])
  const back = (letters: number) => told({ kind: 'came_back' }, { package: 'refunds', workflow: 'answer', came: '2027-01-02' }, { letters })
  expect(say(back(1))).toEqual(['A mail of answer came back as undeliverable on 2 Jan, and nobody has seen to it yet', 'Eine E-Mail von answer kam am 2. Jan. als unzustellbar zurück, und noch niemand hat sich darum gekümmert'])
  expect(say(back(3))).toEqual(['3 mails of answer came back as undeliverable on 2 Jan, and nobody has seen to them yet', '3 E-Mails von answer kamen am 2. Jan. als unzustellbar zurück, und noch niemand hat sich darum gekümmert'])
  expect([placeOf(back(1))?.parts, foundMore(en, back(1), VIENNA, NOW)]).toEqual([['came-back'], []])
  const may = told({ kind: 'request_due', days: 7 }, { what: 'may_have_come' }, { asks: 1, came: '2026-12-20' })
  expect(say(may)).toEqual(['Somebody may have asked about their data on 20 Dec 2026, and nobody has looked at it yet', 'Jemand hat am 20.12.2026 vielleicht nach den eigenen Daten gefragt, und niemand hat es sich angesehen'])
  expect(say(told({ kind: 'request_due', days: 7 }, { what: 'may_have_come' }, { asks: 3, came: '2026-12-20' }))[0]).toBe('3 people may have asked about their data, the first one on 20 Dec 2026, and nobody has looked at it yet')
  const due = (day: string, asked = 'delete') => told({ kind: 'request_due', days: 7 }, { what: 'noted', request: '12' }, { asked, due: day })
  expect(say(due('2027-01-02'))).toEqual(['The request no. 12 of a person wants an answer by 2 Jan', 'Die Anfrage Nr. 12 einer Person braucht bis 2. Jan. eine Antwort'])
  expect(say(due('2026-12-20'))).toEqual(['The request no. 12 of a person should have been answered by 20 Dec 2026', 'Die Anfrage Nr. 12 einer Person hätte bis 20.12.2026 beantwortet sein müssen'])
  expect([foundMore(en, may, VIENNA, NOW), foundMore(en, due('2027-01-02'), VIENNA, NOW), foundMore(en, due('2027-01-02', 'newer'), VIENNA, NOW)]).toEqual([[], [{ name: 'alerts.fact.asked', text: 'Deletion' }], [{ name: 'alerts.fact.asked', text: 'newer' }]])
  expect([placeOf(may)?.parts, placeOf(due('2027-01-02'))?.parts, shortAbout(due('2027-01-02').about)]).toEqual([['requests'], ['requests', '12'], '12'])
  // the last second of the day before in Vienna
  expect(say(told({ kind: 'ends_soon', days: 14 }, { what: 'secret', connection: 'orders' }, { until: '2027-01-04T22:59:59Z' }))).toEqual(['The secret of orders ends on 4 Jan', 'Das Geheimnis von orders endet am 4. Jan.'])
  // the last evening of the year in Vienna, when it is still the old one in UTC: the day is one of the new year, and now too
  setSystemTime(new Date('2026-12-31T23:30:00Z'))
  expect(say(told({ kind: 'ends_soon', days: 14 }, { what: 'secret', connection: 'orders' }, { until: '2027-01-04T22:59:59Z' }))[0]).toBe('The secret of orders ends on 4 Jan')
  expect(say(told({ kind: 'ends_soon', days: 14 }, { what: 'release_key', name: 'acme-2026' }, { until: null }))[0]).toBe('The release key acme-2026 ends soon')
  for (const [about, thing] of [
    [{ what: 'bot_certificate', channel: 'teams' }, 'The certificate of the bot of teams'],
    [{ what: 'model_certificate', connection: 'azure' }, 'The certificate of azure, a connection to models,'],
    [{ what: 'sender_certificate', trigger: 'loans.orders', certificate: 'shop.example' }, 'The certificate shop.example of an event address'],
    [{ what: 'setting', setting: 'signIn.clientSecret', days: '7' }, 'The time of signIn.clientSecret of the settings file'],
  ] as const) expect(say(told({ kind: 'ends_soon', days: 14 }, about, { until: null }))[0]).toBe(`${thing} ends soon`)
  expect(say(told({ kind: 'ends_soon', days: 14 }, { what: 'agent', package: 'refunds', agent: 'clerk' }, { until: '2027-01-04T22:59:59Z' }))[0]).toBe('The time of the agent clerk ends on 4 Jan')
  // a kind that a later version of the Runtime adds
  expect(say(told({ kind: 'ends_soon', days: 14 }, { what: 'something.new', name: 'x' }, { until: null }))[0]).toBe('Something of x ends soon')
  // many at once are one message
  const several = told({ kind: 'connection_away' }, { several: 'yes' }, { first: { connection: 'orders' }, count: 12, among: ['orders', 'crm'], refused: false })
  expect(say(several)[0]).toBe('orders does not answer, and 11 more like this')
  expect(foundMore(en, several, VIENNA, NOW)).toEqual([{ name: 'alerts.fact.among', text: 'orders, crm' }])
  expect(foundMore(en, told({ kind: 'runs_failed', percent: 5 }, {}, { failed: 4, ended: 66, most: 'refunds.refund' }), VIENNA, NOW)).toEqual([{ name: 'alerts.fact.failed', text: '4 of 66 failed' }, { name: 'alerts.fact.most', text: 'refunds.refund' }])
  expect(foundMore(en, told({ kind: 'schedule_late' }, {}, { due: '2026-12-28T07:00:00Z' }), VIENNA, NOW)[0]!.text).toBe('28 Dec, 08:00')
})

test('a run whose tries are over: each try with its time and its reason, and the way to the run', () => {
  const NIGHT = { title: 'Close of the day', planned: '2026-12-28T01:00:00Z', isSchedule: true, tries: [{ number: 1, at: '2026-12-28T01:00:01Z', as: 'away', system: 'bank', step: 'Book' }, { number: 2, at: '2026-12-28T01:30:00Z', as: 'other', step: 'Book' }] }
  const said = (found: object, about: Record<string, string> = { run: 'r-1' }, kind = 'tries_over') => [en, de].map((texts) => plain(foundTitle(texts, told({ kind } as When, about, { ...NIGHT, ...found }), VIENNA)))
  expect(said({ state: 'over', why: 'last' })).toEqual(['“Close of the day” of 28 Dec, 02:00 did not go well, 2 times', '„Close of the day“ vom 28. Dez., 02:00 ist nicht gut gegangen, 2 Mal'])
  expect(said({ state: 'over', why: 'last', tries: NIGHT.tries.slice(0, 1) })[0]).toBe('“Close of the day” of 28 Dec, 02:00 did not go well')
  expect(said({ state: 'asks', why: 'changed', isSchedule: false })).toEqual(['A run of “Close of the day” failed, and somebody has to go on with it', 'Ein Lauf von „Close of the day“ ist fehlgeschlagen, und jemand muss weitermachen'])
  expect(said({ state: 'waits' }, { run: 'r-1', try: '1' })[0]).toBe('“Close of the day” of 28 Dec, 02:00 failed and is tried again')
  const one = told({ kind: 'tries_over' }, { run: 'r-1' }, { ...NIGHT, state: 'over', why: 'last' })
  expect(foundMore(en, one, VIENNA, NOW)).toEqual([{ name: 'alerts.fact.tries', text: '28 Dec, 02:00: bank was away; 28 Dec, 02:30: failed at “Book”' }])
  expect(foundMore(en, told({ kind: 'tries_over' }, { run: 'r-1', try: '1' }, { ...NIGHT, tries: NIGHT.tries.slice(0, 1), next: '2026-12-28T01:30:00Z' }), VIENNA, NOW)[1]).toEqual({ name: 'alerts.fact.next', text: '28 Dec, 02:30' })
  expect(placeOf(one)).toEqual({ parts: ['runs', 'r-1'], text: 'alerts.to.run' })
  expect(placeOf(told({ kind: 'tries_over' }, { several: 'yes' }, { first: { run: 'r-1' }, count: 12, among: [] }))).toEqual({ parts: ['runs'], query: 'state=failed', text: 'alerts.to.runs.failed' })
})

test('a moment by the clock of the area, also on the day on which the clocks change, and with the year when it is another one', () => {
  expect([whenIn(en, '2026-12-28T07:41:00Z', NOW, VIENNA), plain(whenIn(de, '2026-12-28T07:41:00Z', NOW, VIENNA)), whenIn(en, '2025-12-28T07:41:00Z', NOW, VIENNA)]).toEqual(['28 Dec, 08:41', '28. Dez., 08:41', '28 Dec 2025, 08:41'])
  expect([whenIn(en, '2026-03-29T00:30:00Z', NOW, VIENNA), whenIn(en, '2026-03-29T01:30:00Z', NOW, VIENNA)]).toEqual(['29 Mar, 01:30', '29 Mar, 03:30'])
  // midnight between two years in the area, and not in London
  expect(whenIn(en, '2026-12-31T23:30:00Z', Date.parse('2027-01-02T10:00:00Z'), VIENNA)).toBe('1 Jan, 00:30')
})

const message = (more: Partial<Message>): Message => ({ kind: 'open', isLast: false, by: 'webhook', to: 'https://oncall.acme.test/hook', state: 'sent', tries: 1, status: 200, code: null, problem: null, at: '2026-12-28T07:41:00Z', endedAt: null, ...more })

test('whom it has reached: the newest message of each way, and people together', () => {
  const say = (...messages: Array<Partial<Message>>) => reachedOf(en, messages.map(message)).map(({ text, tone }) => `${tone}: ${text}`)
  expect(say({ tries: 2 })).toEqual(['good: Webhook oncall.acme.test: 200, after 2 tries'])
  expect(say({ state: 'failed', status: 503, tries: 6 }, { by: 'teams', to: 'on-call', status: 202 })).toEqual(['bad: Webhook oncall.acme.test: 503, after 6 tries: it did not arrive', 'good: Teams “on-call”: 202'])
  expect(say({ state: 'waits', status: null, tries: 0 })).toEqual(['waits: Webhook oncall.acme.test: on its way'])
  expect(say(...['Ada', 'Otto'].map((to) => ({ by: 'email' as const, to, status: null })), { by: 'email', to: 'Mia', status: null, state: 'failed' })).toEqual(['good: Email to 2 people', 'bad: Email to Mia did not arrive'])
  // the first one failed, and the one that says it again has arrived
  expect(say({ state: 'failed', status: 503 }, { kind: 'again' })).toEqual(['good: Webhook oncall.acme.test: 200'])
  // the end was not needed where nobody had heard of the beginning
  expect(say({ state: 'failed', status: 503 }, { kind: 'over', state: 'not_needed', status: null })).toEqual(['bad: Webhook oncall.acme.test: 503: it did not arrive'])
})

test('how it stands, in words and a colour that says the same', () => {
  const taken = { by: { id: 'p1', name: 'Adam' }, at: '2026-12-28T07:45:00Z' }
  const since = '2026-12-28T07:31:00Z'
  expect(stateOfTold(en, { taken: null, overAt: null, overWhy: null, since, about: {} })).toEqual({ text: 'Now', tone: 'bad' })
  expect(stateOfTold(en, { taken, overAt: null, overWhy: null, since, about: {} })).toEqual({ text: 'Taken by Adam', tone: 'info' })
  expect(stateOfTold(en, { taken, overAt: '2026-12-28T08:11:00Z', overWhy: 'fine', since, about: {} })).toEqual({ text: 'Over after 40\u00a0min', tone: 'good' })
  expect(stateOfTold(en, { taken: null, overAt: '2026-12-28T08:11:00Z', overWhy: 'off', since, about: {} })).toEqual({ text: 'Switched off', tone: 'none' })
  expect(stateOfTold(de, { taken: { ...taken, by: { id: 'p1', name: null } }, overAt: null, overWhy: null, since, about: {} }).text).toBe('Übernommen von Jemand')
})

test('what judges find: critical ones each by themselves, and one message for everything else of a day', () => {
  expect(both(rule({ kind: 'finding', from: 'low' }))).toEqual([
    'A judge finds something that is not good | critical at once, everything else once a day at 08:00', 'Ein Gutachter findet etwas, das nicht gut ist | Kritisches sofort, alles andere einmal am Tag um 08:00',
  ])
  expect(both(rule({ kind: 'finding', from: 'critical', package: 'refunds' }))[0]).toBe('A judge finds something critical | Package refunds · at once')
  expect((['high', 'medium'] as const).map((from) => both(rule({ kind: 'finding', from }))[1])).toEqual([
    'Ein Gutachter findet etwas von mindestens hoher Schwere | Kritisches sofort, alles andere einmal am Tag um 08:00', 'Ein Gutachter findet etwas von mindestens mittlerer Schwere | Kritisches sofort, alles andere einmal am Tag um 08:00',
  ])
  const say = (one: Told): string[] => [en, de].map((texts) => plain(foundTitle(texts, one, VIENNA)))
  const more = (one: Told): string[] => foundMore(en, one, VIENNA, NOW).map(({ name, text }) => `${en.t(name)}: ${plain(text)}`)
  const critical = told({ kind: 'finding', from: 'low' }, { package: 'refunds', agent: 'clerk', judge: 'ready:leaks-nothing@1' }, { title: 'Leaks nothing', findings: 2, last: '2026-12-28T00:10:00Z' }, { titles: { package: 'Refunds', agent: 'Clerk' } })
  expect(say(critical)).toEqual(['Agent Clerk of Refunds: “Leaks nothing” found something critical', 'Agent Clerk von Refunds: „Leaks nothing“ hat etwas Kritisches gefunden'])
  expect(more(critical)).toEqual(['How often: 2', 'Found last: 28 Dec, 01:10'])
  expect(placeOf(critical)).toEqual({ parts: ['quality', 'refunds', 'clerk'], text: 'alerts.to.quality' })
  const found = { findings: 12, high: 2, medium: 4, low: 6, from: '2026-12-27T07:00:00Z', until: '2026-12-28T07:00:00Z', worst: [{ package: 'refunds', agent: 'clerk', judge: 'judge:values', title: 'Gave the right <b>values</b>', severity: 'high', findings: 2 }], more: 3 }
  const day = told({ kind: 'finding', from: 'low' }, { day: '2026-12-28' }, found)
  expect(say(day)).toEqual(['Judges found 12 things that are not good: 2 high, 4 medium, and 6 low', 'Gutachter fanden 12 Dinge, die nicht gut sind: 2 hoch, 4 mittel und 6 gering'])
  expect(more(day)).toEqual(['The worst of them: “Gave the right <b>values</b>”, high, 2 times (Agent clerk of refunds); and 3 more', 'Found: from 27 Dec, 08:00 to 28 Dec, 08:00'])
  expect(placeOf(day)).toEqual({ parts: ['quality'], text: 'alerts.to.quality' })
  const one = { ...found, findings: 1, high: undefined, medium: undefined, low: 1, worst: [], more: 0 }
  expect(say(told({ kind: 'finding', from: 'low', package: 'refunds' }, { package: 'refunds', day: '2026-12-28' }, JSON.parse(JSON.stringify(one))))[0]).toBe('Package refunds: Judges found 1 thing that is not good: 1 low')
  // it is told once: nothing goes on, and nothing gets over
  const state = { taken: null, overAt: null, overWhy: null, since: found.until }
  expect([stateOfTold(en, { ...state, about: day.about }), stateOfTold(en, { ...state, about: day.about, overAt: '2026-12-28T23:00:00Z', overWhy: 'fine' })]).toEqual([{ text: 'Told once', tone: 'info' }, { text: 'Told once', tone: 'info' }])
  expect(stateOfTold(en, { ...state, about: critical.about }).text).toBe('Now')
})

test('where somebody looks after it', () => {
  const place = (one: Told) => placeOf(one)?.parts.join('/')
  expect(place(told({ kind: 'connection_away' }, { connection: 'orders' }, {}))).toBe('connections/all/orders')
  expect(place(told({ kind: 'connection_away' }, { several: 'yes' }, {}))).toBe('connections')
  expect(place(told({ kind: 'model_away' }, { connection: 'main', model: 'large' }, {}))).toBe('problems')
  expect(place(told({ kind: 'model_changed' }, { connection: 'main', model: 'large', version: 'x' }, {}))).toBe('models')
  expect(place(told({ kind: 'score', under: 4 }, { package: 'refunds', agent: 'clerk' }, {}))).toBe('quality/refunds/clerk')
  expect(place(told({ kind: 'budget', percent: 80 }, { budget: 'area-day' }, {}))).toBe('limits')
})

test('why a message did not arrive has words for each answer of the Runtime, and one for a new one', () => {
  expect(whyWords(en, { code: 'answer', status: 503 })).toBe('The other side answered 503.')
  expect(whyWords(de, { code: 'timeout', status: null })).toBe('Die andere Seite hat nicht rechtzeitig geantwortet.')
  expect(whyWords(en, { code: 'certificate', status: null })).toBe('The other side shows a certificate that this installation does not trust.')
  expect(whyWords(en, { code: 'something_new', status: null })).toBe('The call failed (something_new).')
})

test('a name from outside is shown as it was written, and never as part of the page', () => {
  const name = '<b>Büro 🏦</b> \u202Eevil'
  expect(whenTitle(en, { kind: 'connection_away', connection: name })).toBe('<b>Büro 🏦</b> [U+202E]evil does not answer')
  expect(tellWords(en, [{ by: 'teams', name }])).toEqual(['Teams “<b>Büro 🏦</b> [U+202E]evil”'])
})

test('one kind of work alone (EVA-3): what it asks, what was found of a tool, and the way to its own scores', () => {
  expect(both(rule({ kind: 'score', package: 'refunds', work: 'talk', under: 3.5 }))).toEqual(['The score of an agent falls under 3.5 | Package refunds · Conversations', 'Die Wertung eines Agenten fällt unter 3,5 | Paket refunds · Gespräche'])
  expect(both(rule({ kind: 'finding', work: 'call', from: 'critical' }))[0]).toBe('A judge finds something critical | Calls of tools · at once')
  const say = (one: Told): string[] => [en, de].map((texts) => plain(foundTitle(texts, one, VIENNA)))
  const titles = { package: 'Refunds', agent: 'Clerk', tool: 'Book a <b>refund</b>' }
  const of = { package: 'refunds', agent: 'clerk' }
  const score = (about: Told['about'], more: object = { titles }) => told({ kind: 'score', under: 4 }, { ...of, ...about }, { score: 3.4, judged: 12 }, more)
  expect(say(score({ work: 'talk' }))).toEqual(['Agent Clerk of Refunds, Conversations: the score is 3.4', 'Agent Clerk von Refunds, Gespräche: Die Wertung ist 3,4'])
  expect(say(score({ work: 'call', tool: 'action:book-refund' }))[0]).toBe('Agent Clerk of Refunds, Calls of “Book a <b>refund</b>”: the score is 3.4')
  // a release that is gone has no titles any more, and a kind that somebody made up is not said
  expect(say(score({ work: 'call', tool: 'action:book-refund' }, {}))[0]).toBe('Agent clerk of refunds, Calls of “book-refund”: the score is 3.4')
  expect(say(score({ work: 'constructor' }))[0]).toBe('Agent Clerk of Refunds: the score is 3.4')
  expect(foundMore(en, score({ work: 'talk' }), VIENNA, NOW).map(({ name, text }) => `${en.t(name)}: ${text}`)).toEqual(['How many were judged: 12'])
  expect(placeOf(score({ work: 'talk' }))).toEqual({ parts: ['quality', 'refunds', 'clerk'], query: 'kind=talk', text: 'alerts.to.quality' })
  expect(placeOf(score({ work: 'call', tool: 'action:book-refund' }))).toEqual({ parts: ['quality', 'refunds', 'clerk'], query: 'kind=call&tool=action%3Abook-refund', text: 'alerts.to.quality' })
  expect(placeOf(score({}))).toEqual({ parts: ['quality', 'refunds', 'clerk'], text: 'alerts.to.quality' })
  expect(say(told({ kind: 'finding', from: 'low', work: 'talk' }, { work: 'talk', day: '2026-12-28' }, { findings: 1, low: 1, worst: [], more: 0 }))[0]).toBe('Conversations: Judges found 1 thing that is not good: 1 low')
})

test('what the rules for texts find: one rule or each of them, how often in which time, and where it stands', () => {
  const when = { withinMinutes: 60, atLeast: 1 }
  expect(both(rule({ kind: 'rule_found', from: 'high', ...when }))).toEqual([
    'A rule finds something of high severity or worse in a text | within 1 hour', 'Eine Regel findet etwas von hoher Schwere oder Schlimmeres in einem Text | Zeitraum 1 Stunde',
  ])
  expect(both(rule({ kind: 'rule_found', from: 'low', withinMinutes: 1440, atLeast: 5, package: 'refunds' }))).toEqual([
    'A rule finds something in a text | Package refunds · within 1 day · in at least 5 runs or texts', 'Eine Regel findet etwas in einem Text | Paket refunds · Zeitraum 1 Tag · in mindestens 5 Läufen oder Texten',
  ])
  expect(both(rule({ kind: 'rule_found', from: 'low', rule: 'promises-return', ...when }))).toEqual([
    'The rule “Promises a return” finds something | within 1 hour', 'Die Regel „Verspricht einen Ertrag“ findet etwas | Zeitraum 1 Stunde',
  ])
  expect(both(rule({ kind: 'rule_found', from: 'critical', rule: 'Discounts', ...when }))).toEqual([
    'The rule “Discounts” finds something | Only what is critical · within 1 hour', 'Die Regel „Discounts“ findet etwas | Nur, was kritisch ist · Zeitraum 1 Stunde',
  ])
  const say = (one: Told): string[] => [en, de].map((texts) => plain(foundTitle(texts, one, VIENNA)))
  const more = (one: Told): string[] => foundMore(en, one, VIENNA, NOW).map(({ name, text }) => `${en.t(name)}: ${plain(text)}`)
  const found = told({ kind: 'rule_found', from: 'high' }, { what: 'rule', rule: 'promises-return' }, { name: 'Promises a gain', severity: 'high', follows: 'ask', runs: 2, notLetIn: 1, last: '2026-12-28T00:10:00Z', run: 'run-9' })
  expect(say(found)).toEqual([
    'The rule “Promises a return” (high) found something in 2 runs and in 1 text that was not let in', 'Die Regel „Verspricht einen Ertrag“ (hoch) hat etwas gefunden: in 2 Läufen und in 1 Text, der nicht eingelassen wurde',
  ])
  expect(more(found)).toEqual([
    'What followed: A person decides', 'Found last: 28 Dec, 01:10',
  ])
  expect(placeOf(found)).toEqual({ parts: ['runs'], query: 'rule=rule%2Fpromises-return', text: 'alerts.to.runs.found' })
  const own = told({ kind: 'rule_found', from: 'low', package: 'refunds' }, { package: 'refunds', what: 'own', rule: 'Discounts & more' }, { name: 'Discounts & more', severity: 'critical', follows: 'refuse', runs: 0, notLetIn: 3, last: '2026-12-28T00:10:00Z' })
  expect(say(own)).toEqual([
    'Package refunds: The rule “Discounts & more” (critical) found something in 3 texts that were not let in', 'Paket refunds: Die Regel „Discounts & more“ (kritisch) hat etwas gefunden: in 3 Texten, die nicht eingelassen wurden',
  ])
  // texts that were not let in made no run: the rules themselves are the place
  expect(placeOf(own)).toEqual({ parts: ['problems', 'rules'], text: 'alerts.to.rules' })
})
