/** What a person writes for an alert, and what becomes of it: the setting, the secrets of its ways, and what is still missing. */
import { expect, test } from 'bun:test'
import { type AlertDraft, draftOf, emptyDraft, fieldOf, isKept, isSame, MOST_WAYS, newName, newWay, type Problems, valueOf, waysOn, withKind } from '../form.ts'
import { newSecret } from '../shared.ts'
import { type Alert, type Kind, TIMED, type Way } from '../words.ts'

const KINDS: readonly Kind[] = ['runs_failed', 'run_slow', 'cost', 'budget', 'score', 'finding', 'rule_found', 'connection_away', 'model_away', 'model_changed', 'approval_waits', 'schedule_late', 'queue_long', 'ends_soon', 'request_due', 'promise_due', 'danger_reported', 'came_back', 'action_unknown', 'tries_over']
/** What a settings file has to say of an alert, and what it may leave out. */
interface Given { when: object; tell?: object[]; forMinutes?: number; againMinutes?: number | null; on?: boolean; quiet?: object }
/** With what the Runtime puts where a rule says nothing. That it takes every rule of the form is a test in the browser (`e2e/alerts.e2e.ts`). */
const whole = ({ when, ...more }: Given) => ({ when: { ...('percent' in when && !('budget' in when) && { withinMinutes: 60, atLeast: 3 }), ...when }, forMinutes: 0, againMinutes: 240, on: true, ...more })
const problemsOf = (draft: AlertDraft): Array<[string, string]> => {
  const read = valueOf(draft)
  return 'problems' in read ? [...(read.problems as Problems)] : []
}
const ruleFrom = (draft: AlertDraft) => {
  const read = valueOf(draft)
  if ('problems' in read) throw new Error(JSON.stringify([...read.problems]))
  return read.value
}
const kept = { state: 'kept', changedBy: { id: 'p1', name: 'Ada' }, changedAt: '2026-12-28T07:00:00Z', oldUntil: null } as const
const saved = (rule: Given, secrets: Alert['secrets'] = []): Pick<Alert, 'alert' | 'rule' | 'secrets'> => ({ alert: 'one', rule: whole(rule), secrets })

test('a new alert of each kind is ready but for an amount that nobody can guess, and tells people by email', () => {
  for (const kind of KINDS) {
    const draft = withKind(emptyDraft('runs_failed', true), kind)
    expect([kind, problemsOf(draft)]).toEqual([kind, kind === 'cost' ? [['usd', 'alerts.form.number.missing']] : []])
    const { rule } = ruleFrom({ ...draft, usd: '50' })
    expect([kind, rule.when.kind, rule.tell]).toEqual([kind, kind, [{ by: 'email', roles: ['operator', 'administrator'] }]])
    expect([kind, rule.forMinutes > 0]).toEqual([kind, TIMED.has(kind) || kind === 'queue_long'])
  }
  // no way is on where nothing can send an email
  expect(problemsOf(emptyDraft('runs_failed', false))).toEqual([['ways', 'alerts.form.ways.missing']])
})

test('an alert that is saved comes back the same, whatever is in it', () => {
  const rules: Given[] = [
    { when: { kind: 'runs_failed', package: 'refunds', agent: 'clerk', percent: 2.5, withinMinutes: 90, atLeast: 7 }, tell: [{ by: 'email', roles: ['finance-lead'], owner: true, people: ['a@acme.test'] }], againMinutes: null, on: false },
    { when: { kind: 'run_slow', seconds: 95 }, tell: [{ by: 'teams', name: 'Finance' }, { by: 'slack', name: '#x', onlyIfFailed: true }], againMinutes: 45 },
    { when: { kind: 'cost', usd: '12.345', per: 'month' }, tell: [{ by: 'webhook', address: 'https://a.test/1' }, { by: 'webhook', address: 'https://a.test/2' }] },
    { when: { kind: 'budget', budget: 'area-day', percent: 80 }, tell: [{ by: 'webhook', address: 'https://a.test/1' }, { by: 'email', roles: ['operator'], onlyIfFailed: true }] },
    { when: { kind: 'score', under: 3.5 }, tell: [{ by: 'email', owner: true }] },
    { when: { kind: 'score', package: 'refunds', agent: 'clerk', work: 'call', under: 4 }, tell: [{ by: 'email', owner: true }] },
    { when: { kind: 'finding', work: 'talk', from: 'low' }, tell: [{ by: 'email', owner: true }] },
    { when: { kind: 'finding', package: 'refunds', from: 'high' }, tell: [{ by: 'email', owner: true }] },
    { when: { kind: 'rule_found', from: 'high', withinMinutes: 60, atLeast: 1 }, tell: [{ by: 'email', owner: true }], againMinutes: null },
    { when: { kind: 'rule_found', package: 'refunds', from: 'low', rule: 'Discounts, large ones', withinMinutes: 1440, atLeast: 25 }, tell: [{ by: 'email', owner: true }] },
    { when: { kind: 'connection_away', connection: 'orders' }, forMinutes: 2880, tell: [{ by: 'email', roles: ['operator'] }], quiet: { weekends: true } },
    { when: { kind: 'request_due', days: 10 }, tell: [{ by: 'email', roles: ['operator'] }], againMinutes: 1440 },
    { when: { kind: 'promise_due', days: 3 }, tell: [{ by: 'email', roles: ['operator'] }], againMinutes: 1440 },
    { when: { kind: 'danger_reported' }, tell: [{ by: 'email', roles: ['operator'] }], againMinutes: 60 },
    { when: { kind: 'came_back' }, tell: [{ by: 'email', roles: ['operator'] }], againMinutes: 1440 },
    { when: { kind: 'model_changed' }, tell: [{ by: 'teams', name: 'Agents' }], againMinutes: null },
    { when: { kind: 'approval_waits', role: 'finance-lead' }, forMinutes: 90, tell: [{ by: 'email', group: true }], quiet: { from: '22:00', to: '07:00' } },
    { when: { kind: 'ends_soon', days: 7 }, tell: [{ by: 'email', roles: ['operator'] }] },
  ]
  for (const language of ['en', 'de'] as const) {
    for (const rule of rules) {
      const one = saved(rule, [kept, kept])
      const draft = draftOf(language, one, true)
      const back = ruleFrom(draft)
      expect(whole(back.rule) as object).toEqual(one.rule.when && (one.rule.when as { usd?: string }).usd === '12.345' ? { ...one.rule, when: { kind: 'cost', usd: '12.3450', per: 'month' } } : one.rule)
      expect(back.secrets).toEqual({})
      expect(isSame(draft, draftOf(language, one, true))).toBe(true)
      // the three switches are always there
      expect(new Set(draft.ways.map(({ kind }) => kind)).size).toBe(3)
    }
  }
})

test('the three ways stand where they always stand, unless one waits for the one before it', () => {
  const kinds = (tell: object[]) => draftOf('en', saved({ when: { kind: 'queue_long', runs: 5 }, tell }, [kept, null, kept]), true).ways.map(({ kind, isOn, was }) => [kind, isOn, was?.place ?? null])
  const [hook, mail, chat] = [{ by: 'webhook', address: 'https://a.test/1' }, { by: 'email', roles: ['operator'] }, { by: 'teams', name: 'Finance' }]
  expect(kinds([hook])).toEqual([['email', false, null], ['chat', false, null], ['webhook', true, 0]])
  expect(kinds([hook, mail, chat])).toEqual([['email', true, null], ['chat', true, 2], ['webhook', true, 0]])
  expect(kinds([hook, { ...mail, onlyIfFailed: true }])).toEqual([['webhook', true, 0], ['email', true, null], ['chat', false, null]])
})

test('a number as people write it, in both ways and never guessed', () => {
  const draft = emptyDraft('runs_failed', true)
  const percent = (text: string): unknown => problemsOf({ ...draft, percent: text })[0]?.[1] ?? (ruleFrom({ ...draft, percent: text }).rule.when.percent)
  expect(['5', ' 2,5 ', '2.5', '0', '', 'five', '-1', '100', '1.250', '99999999999'].map(percent)).toEqual([
    5, 2.5, 2.5, 0, 'alerts.form.number.missing', 'alerts.form.number.wrong', 'alerts.form.number.wrong', 'alerts.form.number.wrong', 'unsure.number', 'alerts.form.number.wrong',
  ])
  expect(problemsOf({ ...draft, atLeast: '2.5' })).toEqual([['atLeast', 'alerts.form.number.whole']])
  // nobody means one and a half runs
  expect(ruleFrom({ ...draft, atLeast: '1,500' }).rule.when).toMatchObject({ atLeast: 1500 })
  expect(problemsOf({ ...draft, within: { count: '2', unit: 'days' } })).toEqual([['within', 'alerts.form.span.wrong']])
  expect(problemsOf({ ...draft, within: { count: '4', unit: 'minutes' } })).toEqual([['within', 'alerts.form.span.wrong']])
  for (const usd of ['1 250,50', '1.250,50', '1,250.50', '1250.50']) expect(ruleFrom({ ...draft, kind: 'cost', usd }).rule.when).toEqual({ kind: 'cost', usd: '1250.50', per: 'day' })
  expect(problemsOf({ ...draft, kind: 'cost', usd: '1.25,50' })).toEqual([['usd', 'alerts.form.number.wrong']])
  expect(problemsOf({ ...draft, kind: 'cost', usd: '0' })).toEqual([['usd', 'alerts.form.number.wrong']])
  expect(problemsOf({ ...draft, kind: 'score', under: '6' })).toEqual([['under', 'alerts.form.number.wrong']])
  expect(problemsOf({ ...draft, kind: 'ends_soon', days: '15' })).toEqual([['days', 'alerts.form.number.whole']])
})

test('how long it lasts: nothing is at once, but where the time is the question', () => {
  const lasts = (kind: Kind, count: string, unit: 'minutes' | 'hours' | 'days' = 'minutes') => ({ ...emptyDraft(kind, true), lasts: { count, unit } })
  expect(ruleFrom(lasts('runs_failed', '')).rule.forMinutes).toBe(0)
  expect(ruleFrom(lasts('runs_failed', '2', 'hours')).rule.forMinutes).toBe(120)
  expect(problemsOf(lasts('connection_away', ''))).toEqual([['lasts', 'alerts.form.number.missing']])
  expect(problemsOf(lasts('connection_away', '0'))).toEqual([['lasts', 'alerts.form.number.missing']])
  expect(problemsOf(lasts('connection_away', '31', 'days'))).toEqual([['lasts', 'alerts.form.span.wrong']])
  expect(problemsOf(lasts('connection_away', 'x'))).toEqual([['lasts', 'alerts.form.number.whole']])
})

test('each way says what it still lacks, and gives its secret beside the setting by its place', () => {
  const [mail, chat, hook] = [newWay('email', { isOn: true, roles: [], people: 'a@acme.test, b@acme.test\nb@acme.test' }), newWay('chat', { isOn: true, name: ' Finance ', secret: ' https://x.test/1 ' }), newWay('webhook', { isOn: true, address: 'https://oncall.acme.test/hook', secret: 'whsec_x' })]
  const draft = { ...emptyDraft('runs_failed', true), ways: [mail, newWay('chat', { name: 'off' }), chat, hook] }
  expect(ruleFrom(draft)).toMatchObject({ rule: { tell: [{ by: 'email', people: ['a@acme.test', 'b@acme.test'] }, { by: 'teams', name: 'Finance' }, { by: 'webhook', address: 'https://oncall.acme.test/hook' }] as Way[] }, secrets: { 1: 'https://x.test/1', 2: 'whsec_x' } })
  const lacks = [newWay('email', { isOn: true, roles: [] }), newWay('email', { isOn: true, people: 'nobody' }), newWay('chat', { isOn: true }), newWay('webhook', { isOn: true }), newWay('webhook', { isOn: true, address: 'oncall.acme.test', secret: 'x' })]
  expect(problemsOf({ ...draft, ways: lacks })).toEqual([
    [`way.${lacks[0]!.key}.who`, 'alerts.form.who.missing'], [`way.${lacks[1]!.key}.people`, 'alerts.form.people.wrong'], [`way.${lacks[2]!.key}.secret`, 'alerts.form.chat.missing'], [`way.${lacks[2]!.key}.name`, 'alerts.form.name.missing'],
    [`way.${lacks[3]!.key}.secret`, 'alerts.form.secret.missing'], [`way.${lacks[3]!.key}.address`, 'alerts.form.address.missing'], [`way.${lacks[4]!.key}.address`, 'alerts.form.address.wrong'],
  ])
  expect(problemsOf({ ...draft, ways: Array.from({ length: MOST_WAYS + 1 }, (_, at) => newWay('webhook', { isOn: true, address: `https://a.test/${at}`, secret: 'x' })) })).toEqual([['ways', 'alerts.form.ways.many']])
})

test('a secret stays with its way, and another address asks for another one', () => {
  const one = saved({ when: { kind: 'schedule_late' }, forMinutes: 15, tell: [{ by: 'webhook', address: 'https://a.test/1' }, { by: 'teams', name: 'Finance' }] }, [kept, { ...kept, state: 'missing' }])
  const draft = draftOf('en', one, true)
  const [, chat, hook] = draft.ways as [AlertDraft['ways'][number], AlertDraft['ways'][number], AlertDraft['ways'][number]]
  expect([isKept(hook), isKept(chat), isKept({ ...hook, address: 'https://a.test/2' }), isKept({ ...hook, address: ' https://a.test/1 ' })]).toEqual([true, false, false, true])
  expect(problemsOf(draft)).toEqual([[`way.${chat.key}.secret`, 'alerts.form.chat.missing']])
  // only another secret is a change too
  expect(isSame(draft, { ...draft, ways: [{ ...chat, secret: 'https://x.test' }, { ...hook, secret: 'whsec_y' }] })).toBe(false)
  // nothing is changed by looking at it
  expect(isSame(draft, { ...draft, ways: draft.ways.map((way) => ({ ...way, isReplacing: true })) })).toBe(true)
})

test('the first way that is on has none before it', () => {
  const [mail, hook] = [newWay('email', { isOn: false }), newWay('webhook', { isOn: true, onlyIfFailed: true, address: 'https://a.test/1', secret: 'x' })]
  expect(waysOn([mail, hook]).map(({ onlyIfFailed }) => onlyIfFailed)).toEqual([false])
  expect(waysOn([{ ...mail, isOn: true }, hook]).map(({ onlyIfFailed }) => onlyIfFailed)).toEqual([false, true])
})

test('quiet times have a beginning and an end, which are not the same', () => {
  const draft = emptyDraft('runs_failed', true)
  expect(problemsOf({ ...draft, quietFrom: '22:00' })).toEqual([['quiet', 'alerts.form.quiet.missing']])
  expect(problemsOf({ ...draft, quietFrom: '22:00', quietTo: '22:00' })).toEqual([['quiet', 'alerts.form.quiet.same']])
  expect(ruleFrom({ ...draft, quietFrom: '22:00', quietTo: '07:00' }).rule.quiet).toEqual({ from: '22:00', to: '07:00' })
  expect(ruleFrom({ ...draft, weekends: true }).rule.quiet).toEqual({ weekends: true })
})

test('another question gets its own time, and no way that only an approval has', () => {
  const draft = { ...emptyDraft('approval_waits', true), ways: [newWay('email', { isOn: true, group: true, roles: [] })] }
  expect(draft.lasts).toEqual({ count: '1', unit: 'days' })
  const other = withKind(draft, 'connection_away')
  // what judges find is told at once, or at the hour of the day
  expect(ruleFrom({ ...withKind({ ...emptyDraft('approval_waits', true) }, 'finding'), lasts: { count: '10', unit: 'minutes' } }).rule).toMatchObject({ when: { kind: 'finding', from: 'low' }, forMinutes: 0 })
  expect([other.lasts, problemsOf(other).map(([, problem]) => problem)]).toEqual([{ count: '10', unit: 'minutes' }, ['alerts.form.who.missing']])
})

test('of a person who waits for an answer is told seven days before and once a day; what stood there for another question does not stay', () => {
  const draft = withKind({ ...emptyDraft('ends_soon', true), days: '3', again: '60', lasts: { count: '10', unit: 'minutes' } }, 'request_due')
  expect(ruleFrom(draft).rule).toMatchObject({ when: { kind: 'request_due', days: 7 }, forMinutes: 0, againMinutes: 1440 })
  expect(problemsOf({ ...draft, days: '30' })).toEqual([])
  expect(problemsOf({ ...draft, days: '31' })).toEqual([['days', 'alerts.form.number.whole']])
  const promised = withKind(draft, 'promise_due')
  expect(ruleFrom(promised).rule).toMatchObject({ when: { kind: 'promise_due', days: 1 }, forMinutes: 0, againMinutes: 1440 })
  expect([problemsOf({ ...promised, days: '14' }), problemsOf({ ...promised, days: '15' })]).toEqual([[], [['days', 'alerts.form.number.whole']]])
  expect(ruleFrom(withKind(promised, 'ends_soon')).rule).toMatchObject({ when: { days: 14 }, againMinutes: 240 })
  expect(ruleFrom(withKind(draft, 'ends_soon')).rule).toMatchObject({ when: { kind: 'ends_soon', days: 14 }, againMinutes: 240 })
})

test('of a letter that says that somebody was hurt is told at once, and each hour until somebody looks after it', () => {
  const draft = withKind({ ...emptyDraft('request_due', true), lasts: { count: '10', unit: 'minutes' } }, 'danger_reported')
  expect(ruleFrom(draft).rule).toMatchObject({ when: { kind: 'danger_reported' }, forMinutes: 0, againMinutes: 60 })
  expect([withKind(draft, 'ends_soon').again, withKind(draft, 'request_due').again, withKind(draft, 'model_changed').again]).toEqual(['240', '1440', ''])
})

test('of a mail that came back is told at once, and once a day until somebody has seen to it', () => {
  const draft = withKind({ ...emptyDraft('request_due', true), lasts: { count: '10', unit: 'minutes' } }, 'came_back')
  expect(ruleFrom(draft).rule).toMatchObject({ when: { kind: 'came_back' }, forMinutes: 0, againMinutes: 1440 })
  expect([newName(draft, new Set()), withKind(draft, 'ends_soon').again, withKind(draft, 'danger_reported').again]).toEqual(['mail-came-back', '240', '60'])
})

test('that another model answers behind a name is told at once and once; another question gets back that it is repeated', () => {
  const draft = withKind({ ...emptyDraft('approval_waits', true), again: '60' }, 'model_changed')
  expect(ruleFrom({ ...draft, lasts: { count: '10', unit: 'minutes' } }).rule).toMatchObject({ when: { kind: 'model_changed' }, forMinutes: 0, againMinutes: null })
  expect(ruleFrom(withKind(draft, 'runs_failed')).rule.againMinutes).toBe(240)
  expect(newName({ kind: 'model_changed' }, new Set(['model-changes']))).toBe('model-changes-2')
})

test('a rule for texts is told from a high severity on, at once and once for its time; another question gets back what it had', () => {
  const draft = withKind(emptyDraft('approval_waits', true), 'rule_found')
  expect(ruleFrom(draft).rule).toMatchObject({ when: { kind: 'rule_found', from: 'high', withinMinutes: 60, atLeast: 1 }, forMinutes: 0, againMinutes: null })
  expect(ruleFrom({ ...draft, rule: 'promises-return', from: 'low', atLeast: '3' }).rule.when).toMatchObject({ from: 'low', rule: 'promises-return', atLeast: 3 })
  expect([['atLeast', '0'], ['atLeast', '1.5'], ['atLeast', '100001'], ['atLeast', '']].map(([field, value]) => problemsOf({ ...draft, [field!]: value }).map(([where]) => where))).toEqual([['atLeast'], ['atLeast'], ['atLeast'], ['atLeast']])
  expect(ruleFrom(withKind({ ...draft, from: 'critical' }, 'runs_failed')).rule).toMatchObject({ when: { kind: 'runs_failed', atLeast: 3 }, againMinutes: 240 })
  expect(ruleFrom(withKind(draft, 'finding')).rule.when).toMatchObject({ kind: 'finding', from: 'low' })
})

test('the name of a new alert says what it is, fits, and is none that was there before', () => {
  const none = new Set<string>()
  expect(newName({ kind: 'runs_failed' }, none)).toBe('runs-fail')
  expect(newName({ kind: 'runs_failed', package: 'help-desk', agent: 'triage' }, none)).toBe('runs-fail-help-desk-triage')
  expect(newName({ kind: 'runs_failed' }, new Set(['runs-fail', 'runs-fail-2']))).toBe('runs-fail-3')
  const long = newName({ kind: 'score', package: 'P_'.repeat(60), agent: 'a' }, new Set([newName({ kind: 'score', package: 'P_'.repeat(60), agent: 'a' }, none)]))
  expect([long.length <= 64, /^[a-z0-9][a-z0-9-]*-2$/.test(long)]).toEqual([true, true])
})

test('what the Runtime says is wrong stands at the field where somebody wrote it', () => {
  const draft = { ...emptyDraft('budget', true), ways: [newWay('email', { isOn: false }), newWay('chat', { isOn: true }), newWay('webhook', { isOn: true })] }
  const [, chat, hook] = draft.ways
  expect(['rule.when.percent', 'rule.when.budget', 'rule.when.kind', 'rule.forMinutes', 'rule.quiet.from', 'rule.againMinutes', 'rule.tell', 'rule.tell.1.address', 'rule.tell.0.name', 'rule.tell.7', 'tell', 'tell.1.address', 'secrets.0', 'secrets.1', 'secrets.7', 'reason'].map((field) => fieldOf(field, draft))).toEqual([
    'budgetPercent', 'budget', 'kind', 'lasts', 'quiet', 'again', 'ways', `way.${hook!.key}.address`, `way.${chat!.key}.name`, 'ways', 'ways', `way.${hook!.key}.address`, `way.${chat!.key}.secret`, `way.${hook!.key}.secret`, null, null,
  ])
  expect(fieldOf('rule.when.percent', { ...draft, kind: 'runs_failed' })).toBe('percent')
})

test('a secret has the form of Standard Webhooks, and no two are the same', () => {
  const made = Array.from({ length: 20 }, newSecret)
  expect(new Set(made).size).toBe(20)
  for (const one of made) expect([one.startsWith('whsec_'), Buffer.from(one.slice(6), 'base64').length]).toEqual([true, 32])
})
