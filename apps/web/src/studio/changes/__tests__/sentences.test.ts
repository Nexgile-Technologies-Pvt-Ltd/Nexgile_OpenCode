/**
 * The sentences of a comparison (STU-7): one for each kind of change of PKG-6, in every language, with the values in the person's format.
 * The changes are real ones: every small change that the format allows in the two larger examples of the package format.
 */
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { CHANGE_KEYS, THING_KINDS, describeChanges, type Change } from '@nexgile/agent-spec/changes'
import { CONDITION_KINDS, CONNECTION_KINDS, EFFECTS, ENTRY_STATES, FAULTS, LINK_MANY, PACKAGE_PARTS, SOURCE_KINDS, STEP_KINDS, TEXT_FORMATS, TOOL_KINDS, WRITTEN_KINDS } from '@nexgile/agent-spec/schema'
import type { Json } from '@nexgile/agent-spec/expr'
import { partsOf } from '@nexgile/agent-spec/signs'
import type { StudioChange } from '@nexgile/platform-client'
import { i18n, setupI18n, SUPPORTED_LANGUAGE_CODES } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json'
import { everyChange, largerChanges } from '@nexgile/agent-spec/changes/__tests__/every-change'
import { placesOf } from '../places'
import { LONGEST_VALUE, sentenceOf, textOf } from '../sentences'

setupI18n()
const { t } = i18n
/** `t` as it is in a language, also in one that the app does not have yet, and then with the numbers and dates of it. */
const speak = (language: string) => { i18n.resolvedLanguage = language }
const spoken = i18n.resolvedLanguage
afterEach(() => { i18n.resolvedLanguage = spoken })

const sent = ({ path: _, ...change }: Change): StudioChange => ({ ...change, line: {}, by: [2], sure: true, touches: 0 })
const change = (key: string, kind: StudioChange['kind'], values: Partial<StudioChange> = {}): StudioChange => ({ key, kind, risk: 'neutral', file: 'a.yaml', part: 'actions', id: 'a', inside: [], line: {}, by: [2], sure: true, touches: 0, ...values })
const said = (one: StudioChange) => textOf(sentenceOf(one, t))

const PAIRS = CHANGE_KEYS.flatMap(({ key, kinds }) => kinds.map((kind) => `${key}.${kind}`))
/** Every real change that differs from the others by more than its place, by its key and kind. */
const changes = new Map<string, StudioChange[]>()
beforeAll(() => {
  const seen = new Set<string>()
  for (const { before, after } of [...everyChange(), ...largerChanges()]) {
    for (const one of [...describeChanges(before, after).changes, ...describeChanges(after, before).changes].map(sent)) {
      const text = JSON.stringify([one.key, one.kind, one.before, one.after])
      if (seen.has(text)) continue
      seen.add(text)
      const pair = `${one.key}.${one.kind}`
      changes.set(pair, [...(changes.get(pair) ?? []), one])
    }
  }
}, 300_000)

/** What a person must never read: a name of a key, a place of a value, a reference as the file has it, or a value that is none. */
const RAW = /studio\.(changes|words|canvas)|\{\{|\}\}|undefined|\[object|NaN|[\uE000\uE001]/
/** Changes of who somebody is. Elsewhere `role:a` is a value that somebody wrote. */
const PEOPLE = /^(approval|entry\.owner|entry\.approved|manifest\.owner|rule\.|step\.(to|stand_in|kind)|agent(?!\.prompts|\.write_files\.templates)|action)\b/

/** Only a digest is another one, and both of them say nothing to a person. */
const DIGESTS = ['agent_call.digest.changed', 'call.digest.changed', 'prompt.digest.changed', 'test.made_from.changed']

describe('a sign that nobody sees (#1625)', () => {
  /** The same value with such a sign in each of its texts. */
  const hide = (value: unknown): unknown =>
    typeof value === 'string' ? value.replace(/(?<=^.)|$/su, '\u200b')
      : Array.isArray(value) ? value.map(hide)
      : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, hide(one)]))
      : value

  test('is written out in every sentence, in what stands below it, and in the place of the change', () => {
    let count = 0
    for (const all of changes.values()) {
      for (const one of all.slice(0, 5)) {
        const { sentence, places } = (() => {
          const next = { ...one, ...(hide({ before: one.before, after: one.after, title: one.title, words: undefined }) as object), inside: one.inside.map((place) => ({ ...place, title: 'St\u202eep' })) } as StudioChange
          return { sentence: sentenceOf(next, t), places: placesOf(next, t) }
        })()
        const { before = '', after = '' } = sentence.below ?? {}
        const shown = [...sentence.pieces.map(({ text }) => text), before, after, ...places].join('\n')
        expect({ key: one.key, kind: one.kind, unseen: partsOf(shown).filter(({ isUnseen }) => isUnseen) }).toEqual({ key: one.key, kind: one.kind, unseen: [] })
        if (shown.includes('[U+200B]')) count++
      }
    }
    expect(count).toBeGreaterThan(500)
  })

  test('two texts that look the same are told apart', () => {
    expect(said(change('agent.title', 'changed', { before: 'Refund', after: 'Re\u200bfund' }))).toContain('Re[U+200B]fund')
    expect(said(change('agent.title', 'changed', { before: 'Refund', after: 'Re\u200bfund' }))).toContain('Refund')
    const { below } = sentenceOf(change('agent.instructions', 'changed', { words: [{ kind: 'same', text: 'Read it.' }, { kind: 'added', text: '\u{e0041}\u{e0042}' }, { kind: 'gap', text: '' }] }), t)
    expect(below?.words).toEqual([{ kind: 'same', text: 'Read it.' }, { kind: 'added', text: '[U+E0041][U+E0042]' }, { kind: 'gap', text: '' }])
  })
})

describe('a sentence for each kind of change', () => {
  test('every pair of key and kind has one in every language, and there is none too many', () => {
    const sentences = Object.keys(en).filter((key) => key.startsWith('studio.changes.say.')).map((key) => key.slice('studio.changes.say.'.length))
    const others = ['action.limit.changed.lowered', 'action.limit.changed.raised', 'agent.added.public', 'agent.team.helpers.changed.other_package', 'approval.own.added.alone', 'approval.own.changed.alone', 'approval.own.changed.together', 'approval.together.changed.reason', 'entry.approved.changed.part', 'entry.source.changed.part',
      'skill_file.added.program', 'skill_file.added.size', 'skill_file.changed.program', 'skill_file.changed.same_size', 'skill_file.changed.size', 'skill_file.removed.program', 'skill_file.removed.size', 'table_file.changed.same_size', 'template.changed.same_size']
    expect(PAIRS.length).toBeGreaterThan(450)
    expect(sentences.sort()).toEqual([...PAIRS, ...others].sort())
    for (const language of SUPPORTED_LANGUAGE_CODES) {
      const messages = i18n.getResourceBundle(language, 'translation') as Record<string, string>
      expect(PAIRS.filter((pair) => !messages[`studio.changes.say.${pair}`]), language).toEqual([])
    }
  })

  test('every real change is said with both values, and nothing of the file comes through', () => {
    expect(PAIRS.filter((pair) => !changes.has(pair))).toEqual([])
    const wrong: string[] = []
    for (const [pair, all] of changes) {
      for (const one of all) {
        const sentence = sentenceOf(one, t)
        const text = textOf(sentence)
        const shown = (name: string) => sentence.pieces.some(({ value }) => value === name)
        // a column has the name that the business system gives it
        if (RAW.test(text) || text.includes('{"') || (PEOPLE.test(pair) && /\b(role|person):[a-z]/.test(text)) || (!pair.startsWith('call.columns.') && /\$\{(input|output|steps|run|item)/.test(text))) wrong.push(`${pair}: ${text}`)
        // both sides are there: in the sentence, or below it
        if (one.kind === 'changed' && !DIGESTS.includes(pair) && !(shown('before') && shown('after')) && sentence.below === null) wrong.push(`${pair} shows no values: ${text}`)
        // and what is different looks different
        const [before, after] = ['before', 'after'].map((name) => sentence.pieces.find(({ value }) => value === name)?.text)
        if (one.kind !== 'added' && one.kind !== 'removed' && before !== undefined && before === after) wrong.push(`${pair} says the same twice: ${text}`)
      }
    }
    expect(wrong).toEqual([])
  })

  test('of two long values that begin with the same, the sentence shows where they are different', () => {
    const [same, end] = [Array.from({ length: 60 }, (_, index) => `word${index}`).join(' '), ' and more'.repeat(60)]
    const sentence = sentenceOf(change('agent.title', 'changed', { before: `${same} 50 pieces${end}`, after: `${same} 500 pieces${end}` }), t)
    const [before, after] = ['before', 'after'].map((name) => sentence.pieces.find(({ value }) => value === name)!.text)
    expect(before).toMatch(/^…word5\d .*word59 50 pieces and more.*…$/)
    expect(after).toMatch(/^…word5\d .*word59 500 pieces and more.*…$/)
    expect(after!.length).toBeLessThanOrEqual(LONGEST_VALUE + 2)
    // and both stand below it as a whole
    expect(sentence.below).toEqual({ form: 'text', before: `${same} 50 pieces${end}`, after: `${same} 500 pieces${end}` })
  })

  test('of a template a page says only how large it is, and two of the same size are no sentence with the same number twice', () => {
    const [small, large] = [{ bytes: 4_096 }, { bytes: 24_576 }]
    expect(sentenceOf(change('template', 'changed', { part: 'templates', before: small, after: large }), t)).toMatchObject({ below: null })
    expect(said(change('template', 'changed', { part: 'templates', before: small, after: large }))).toBe('This template is another file. It has 24.0 kB now, and had 4.0 kB.')
    expect(said(change('template', 'changed', { part: 'templates', before: small, after: small }))).toBe('This template is another file, with the same size.')
    expect(said(change('template', 'added', { part: 'templates', after: small }))).toBe('This template is new. It has 4.0 kB.')
  })

  test('the kind, the columns and the language of a file that a step writes', () => {
    const of = (key: string, before: Json | undefined, after: Json | undefined) => said(change(`step.${key}`, before === undefined ? 'added' : after === undefined ? 'removed' : 'changed', { part: 'workflows', before, after }))
    expect(of('as', 'docx', 'pdf')).toBe('The step now writes a PDF. It was a Word document.')
    expect(of('columns', undefined, [{ field: 'sku', heading: 'Article' }, { field: 'count' }, { field: 'net', heading: 'net' }])).toBe('The table now has only these columns: Article (sku), count, and net.')
    expect(of('language', undefined, 'de')).toBe('Numbers and dates in the file are now written as in German.')
    expect(of('language', 'python', 'javascript')).toBe('The language is now JavaScript. It was Python.')
    expect(of('name', 'Letter to ${input.supplier}', 'Claim of ${input.supplier}')).not.toContain('${')
  })

  test('each word of the format has its own', () => {
    const groups: Record<string, readonly string[]> = {
      effect: EFFECTS, is: CONDITION_KINDS, connection: CONNECTION_KINDS, fault: FAULTS, many: LINK_MANY, format: TEXT_FORMATS, source: SOURCE_KINDS, step: STEP_KINDS, state: ENTRY_STATES, written: WRITTEN_KINDS,
      named: [...TOOL_KINDS, 'object'], type: ['string', 'integer', 'boolean', 'array', 'object'],
    }
    for (const [group, words] of Object.entries(groups)) for (const word of words) expect(en, `${group}.${word}`).toHaveProperty([`studio.changes.word.${group}.${word}`])
    for (const part of Object.keys(PACKAGE_PARTS)) expect(en, part).toHaveProperty([`studio.changes.part.${part}`])
  })

  test('the place, from the outside to the inside', () => {
    const inside = [{ what: 'step', id: 'ask', title: 'Ask the finance lead' }, { what: 'form_field', id: 'note' }]
    expect(placesOf(change('form_field.label', 'changed', { part: 'workflows', title: 'Refund a customer', inside }), t)).toEqual(['Workflow Refund a customer', 'Step Ask the finance lead', 'Field of the form note'])
    expect(placesOf(change('data.kind', 'changed', { inside: [{ what: 'input' }, { what: 'items' }] }), t)).toEqual(['Action a', 'What it gets', 'Each item of the list'])
    expect(placesOf({ ...change('x', 'changed', { part: 'dreams', file: 'dreams/a.yaml', inside: [{ what: 'cloud', id: 'c' }] }), id: undefined }, t)).toEqual(['dreams/a.yaml', 'c'])
    for (const all of changes.values()) for (const one of all) for (const place of placesOf(one, t)) expect(place).not.toMatch(RAW)
    // only the name stands there where a kind has no word, and nobody knows what "shop" is
    for (const what of THING_KINDS) expect(placesOf(change('x', 'changed', { inside: [{ what, id: 'shop' }] }), t)[1]).not.toBe('shop')
    expect(placesOf(change('thing_part', 'added', { part: 'things', id: 'customer', title: 'Customer', inside: [{ what: 'source', id: 'shop' }] }), t)).toEqual(['Thing Customer', 'Source shop'])
  })
})

describe('what a person has to see first', () => {
  const limit = (max: string, more: object = {}) => ({ sum_of: '${input.amount}', currency: 'EUR', max, per: 'day', for: 'agent', ...more })

  test('a limit that was raised says so, with both amounts', () => {
    expect(said(change('action.limit', 'changed', { risk: 'riskier', before: limit('5000.00'), after: limit('8000.00') }))).toBe(
      'The limit was raised. Now: At most EUR\u00a08,000.00 a day for each agent. Before: At most EUR\u00a05,000.00 a day for each agent.',
    )
    expect(said(change('action.limit', 'changed', { risk: 'safer', before: limit('5000.00'), after: limit('50.00') }))).toStartWith('The limit was lowered. Now: At most EUR\u00a050.00 a day')
    expect(said(change('action.limit', 'changed', { risk: 'unclear', before: limit('5000.00', { currency: 'JPY' }), after: limit('5000.00') }))).toStartWith('The limit is another one. Now: At most EUR\u00a05,000.00 a day for each agent. Before: At most JPY\u00a05,000.00')
    // another amount is added up: the sentence of the limit does not name it
    expect(said(change('action.limit', 'changed', { risk: 'unclear', before: limit('5.00'), after: limit('5.00', { sum_of: '${input.fee}' }) }))).toBe('The limit is another one. Now: sum_of: “fee” Before: sum_of: “amount”')
  })

  test('no limit at all, with its reason', () => {
    expect(said(change('action.limit.kind', 'changed', { before: limit('5000.00'), after: { max: 'none', reason: 'It only sets a mark.' } }))).toBe(
      'How much this action may do is limited in another way. Now: No limit. The reason: It only sets a mark. Before: At most EUR\u00a05,000.00 a day for each agent.',
    )
  })

  test('a workflow that decides about a person: about whom, who looks at it again, and how to ask for that', () => {
    const about = (by: string) => ({ person: 'the customer', review: { by, how: 'Write to us within 30 days.' } })
    expect(said(change('workflow.decides_about', 'removed', { risk: 'riskier', before: about('role:finance-head') }))).toBe(
      'This workflow no longer says that it decides about a person. So there is no decision record, and the person does not read how to ask for a review. It was: the customer. A review is done by the role finance-head. How the person asks for it: Write to us within 30 days.',
    )
    expect(said(change('workflow.decides_about', 'changed', { before: about('role:finance-head'), after: about('role:clerk') }))).toEndWith(
      'Now: the customer. A review is done by the role clerk. How the person asks for it: Write to us within 30 days. Before: the customer. A review is done by the role finance-head. How the person asks for it: Write to us within 30 days.',
    )
  })

  test('nobody has to say yes any more', () => {
    const before = { when: 'decimal(${input.amount}) > 500', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' }
    expect(said(change('approval.kind', 'changed', { before, after: { when: 'never', reason: 'Small.' } }))).toBe(
      'Who has to say yes is different. Now: Nobody has to say yes. The reason: Small. Before: finance-lead has to say yes when “amount” is more than 500. After 48 hours without a decision finance-head is asked too.',
    )
  })

  test('whoever wants something for themselves decides alone, or no longer alone (#2104)', () => {
    const own = (only: boolean, reason = 'It is their own ticket.') => ({ reason, ...(only && { only: true }) })
    const says = (kind: 'added' | 'changed' | 'removed', before?: object, after?: object) => said(change('approval.own', kind, { ...(before && { before }), ...(after && { after }) } as never))
    expect(says('added', undefined, own(true))).toStartWith('Whoever wants it for themselves now decides alone. Nobody else is asked,')
    expect(says('added', undefined, own(false))).toStartWith('A person may now approve what they started themselves.')
    expect(says('changed', own(false), own(true))).toStartWith('Whoever wants it for themselves now decides alone. Before, others with this role could decide too, and read the request.')
    expect(says('changed', own(true), own(false))).toStartWith('Others with this role may now decide too, and read the request.')
    expect(says('changed', own(true), own(true, 'Another one.'))).toStartWith('A person may still approve what they started themselves. The reason for it is another one.')
    expect(says('removed', own(true))).toStartWith('A person may no longer approve what they started themselves.')
  })

  test('a new action says how much it may do, who approves it, and whether it can be taken back', () => {
    const action = { limit: [limit('10.00'), { count_of: 'actions', max: 1, per: 'case', for: 'area' }], approval: { when: 'never', reason: 'Small.' }, effect: 'final' }
    expect(said(change('action', 'added', { after: action }))).toBe(
      'This action is new. At most EUR\u00a010.00 a day for each agent. At most once in one case for the whole area together. Nobody has to say yes. The reason: Small. It cannot be taken back.',
    )
  })

  test('an agent that may now change something', () => {
    const agent = { mode: 'act', tools: ['read:get-invoice', 'action:book-refund'], budget: { money: { amount: '0.20', currency: 'EUR' } } }
    expect(said(change('agent', 'added', { after: agent }))).toBe(
      'This agent is new. The agent may also use the actions in its list, which can change something. What it may use: the read get-invoice and the action book-refund, which can change something. The most that one step may cost: EUR\u00a00.20.',
    )
    expect(said(change('agent.tools', 'added', { after: 'action:book-refund' }))).toBe('The agent may now use the action book-refund, which can change something.')
    expect(said(change('agent', 'added', { after: { ...agent, mode: 'read', tools: ['read:get-invoice'], chat: { public: { tools: [] } } } }))).toStartWith(
      'This agent is new, and people without an account can talk with it, once an administrator of the area opens it. The agent can only look things up.',
    )
  })
})

describe('values in the format of the person', () => {
  test('numbers, money, times and days follow the language', () => {
    const budget = change('agent.budget.money', 'changed', { before: { amount: '1000.00', currency: 'EUR' }, after: { amount: '1250.50', currency: 'EUR' } })
    const day = change('entry.valid.from', 'changed', { before: '2027-01-31', after: '2027-03-01' })
    expect(said(budget)).toBe('One step of this agent may now cost at most EUR\u00a01,250.50. It was EUR\u00a01,000.00.')
    expect(said(day)).toBe('It now holds from Mar 1, 2027. It was Jan 31, 2027.')
    speak('de')
    expect(said(budget)).toContain('1.250,50\u00a0EUR')
    expect(said(day)).toContain('01.03.2027')
    expect(said(change('agent.max_answer_tokens', 'changed', { before: 5, after: 48_000 }))).toContain('48.000 tokens')
    expect(said(change('approval.when', 'changed', { before: 'always', after: 'decimal(${input.amount}) > 12500.5' }))).toContain('12.500,5')
    speak('ar')
    expect(said(day)).toMatch(/2027|٢٠٢٧/)
    speak('nonsense-that-is-no-language')
    expect(said(budget)).toContain('EUR\u00a01,250.50')
  })

  test('how much newer documents count more is said in words and in numbers (KNW-9)', () => {
    const own = { half_after_days: 90, never_below: 0.2, field: 'valid from' }
    expect(said(change('call.age', 'added', { after: { counts: 'much' } }))).toBe('It now says itself how much newer documents count more: much, after two years half as much.')
    expect(said(change('call.age', 'changed', { before: { counts: 'a_little', day: 'made' }, after: own }))).toBe(
      'Newer documents now count more like this: after 90 days half as much, never below 0.2, by the field “valid from”. It was: a little, of two that fit alike the newer one first, by the day it was made.',
    )
    // without a floor it is the usual one, and one day is one day
    expect(said(change('call.age', 'removed', { before: { half_after_days: 1 } }))).toBe('The settings of the knowledge base say again how much newer documents count more. It was: after 1 day half as much, never below 0.3.')
    // one of a newer format, or cut
    expect(said(change('call.age', 'added', { after: { counts: 'soon' } }))).toContain('soon')
    expect(said(change('call.age', 'added', { after: null }))).toContain('…')
  })

  test('a schedule has words only when they say when it is', () => {
    const plan = (cron: string) => (said(change('trigger.cron', 'changed', { part: 'workflows', before: '0 6 * * *', after: cron })))
    for (const [cron, words] of [
      ['*/15 * * * *', 'every 15 minutes'], ['*/45 * * * *', 'by the schedule */45 * * * *'], ['*/7 * * * *', 'by the schedule */7 * * * *'], ['5 * * * *', 'every hour, at minute 5'],
      ['0 9 28 * *', 'every month on day 28 at 9:00'], ['0 9 31 * *', 'in each month that has a day 31, at 9:00'], ['0 9 * * 1-5', 'from Monday to Friday at 9:00'],
    ] as const) expect(plan(cron).replaceAll('\u202f', ' ')).toContain(words)
  })
  test('one and many', () => {
    const items = (before: number, after: number) => said(change('data.maxItems', 'changed', { before, after }))
    expect(items(1, 12_000)).toBe('The list now has at most 12,000 items. It was 1 item.')
  })

  test('a value in an action is one of the action, and in a workflow one from its start or from a step', () => {
    const values = { before: 'x', after: '${input.amount}' }
    expect(said(change('check.with', 'changed', values))).toBe('To look up whether the action has happened, this field now gets “amount”. It got x.')
    expect(said(change('check.same', 'added', { after: { note: '${output.text}' } }))).toBe('“note” has to stand there as it was sent. What stands there is “text” of the result.')
    expect(said(change('check.may_differ', 'removed', { before: { note: 'It is cut.' } }))).toBe('Nothing may stand there otherwise any more without a word. Before: “note” may stand there otherwise, and nobody hears of it. Why: It is cut.')
    expect(said(change('check.changed_since', 'added', { after: { then: 'do_it', reason: 'The stock changes all day.' } }))).toBe('When somebody has changed in the business system what this action left there before, it changes that back, and nobody hears of it. Why: The stock changes all day.')
    const inWorkflow = change('step.with', 'changed', { ...values, part: 'workflows', before: '${steps.read.output.total}' })
    expect(said(inWorkflow)).toBe('For this field, the step now hands on “amount” from the start. It was “total” of “read”.')
    expect(textOf(sentenceOf(inWorkflow, t, new Map([['read', 'Read the letter']])))).toEndWith('It was “total” of “Read the letter”.')
  })

  test('only what is different, when the words say the same of both', () => {
    const approved = { by: 'person:mia@acme.test', at: '2027-01-01T10:00:00Z', digest: 'sha256:1', tested: true }
    expect(said(change('entry.approved', 'changed', { before: approved, after: { ...approved, note: 'Seen again.' } }))).toBe('The approval is by the same person and of the same time, but this in it is different: note: Seen again. It was: none.')
    const source = { kind: 'document', ref: 'refunds.pdf', place: 'page 4', read_at: '2027-01-01T10:00:00Z' }
    expect(said(change('entry.source', 'changed', { before: [source, source], after: [source, { ...source, digest: 'sha256:2' }] }))).toBe('It comes from the same place, but this about it is different: digest: sha256:2. It was: none.')
    expect(said(change('entry.source', 'changed', { before: [source], after: [{ ...source, place: 'page 5' }] }))).toBe('It now comes from the document refunds.pdf, page 5. It came from the document refunds.pdf, page 4.')
  })

  test('the answer of a test in which somebody gives a file says its name and its text (#1691)', () => {
    const answer = { step: 'ask', by: 'role:finance-lead', value: { letter: { name: 'letter.pdf', text: 'The lamp arrived broken.' }, note: 'by post' } }
    const added = said(change('test.answers', 'added', { part: 'tests', file: 'tests/a.yaml', after: [answer] }))
    for (const words of ['letter.pdf', 'The lamp arrived broken.', 'by post', 'ask', 'finance-lead']) expect(added).toContain(words)
    expect(added).not.toMatch(RAW)
    const changed = said(change('test.answers', 'changed', { part: 'tests', file: 'tests/a.yaml', before: [answer], after: [{ ...answer, value: { letter: { name: 'photo.jpg' } } }] }))
    for (const words of ['letter.pdf', 'photo.jpg']) expect(changed).toContain(words)
  })
  test('a message in a test of a conversation says what its answer has to hold (#1988)', () => {
    const answer = { has: ['30 days', 'receipt'], has_not: ['never'], sources: ['read:find-rules'], judge: ['Is it polite?'] }
    expect(said(change('test.talk', 'added', { after: [{ says: 'What are the rules?', answer }, { says: 'Thank you' }] }))).toBe(
      'In the test, the person now writes: “What are the rules?” (the answer has "30 days" and "receipt", does not have "never", names as its source find-rules, and is asked about by a judge: "Is it polite?"); “Thank you”.',
    )
    expect(said(change('test.talk', 'changed', { before: [{ says: 'Hello' }], after: [{ says: 'Hello', files: [{ name: 'note.txt', text: 'x' }] }] }))).toBe('In the test, the person now writes: “Hello” with note.txt. It was: “Hello”.')
    expect(said(change('test.talk', 'removed', { before: [{ says: '', files: [{ name: 'photo.jpg' }] }] }))).toBe('In the test, the person no longer writes: nothing, with photo.jpg.')
  })

  test('what agents remember when a test begins is all said', () => {
    const memory = [{ agent: 'reader', about: 'cus-1', text: 'She likes letters.' }, { agent: 'clerk', text: 'Round to cents.' }]
    expect(said(change('test.memory', 'added', { after: memory }))).toBe('At the start of the test, an agent now remembers: “She likes letters.” (reader, about cus-1); “Round to cents.” (clerk).')
  })

  test('a known answer without days is one over all rows', () => {
    const now = (after: object) => said(change('number.known', 'changed', { before: { from: '2025-01-01', to: '2025-12-31', is: 7 }, after: after as Json }))
    expect(now({ is: 1_200 })).toContain('1,200 over all rows')
    expect(now({ is: 1_200, where: "region = 'north'" })).toMatch(/1,200 over all rows where .*north/)
    for (const one of [{ is: 1 }, { is: 1, from: '2026-01-01', to: '2026-12-31' }, { is: 1, where: 'x = 1' }]) expect(now(one)).not.toMatch(RAW)
  })
  test('two values that look the same in words are shown as they stand in the file', () => {
    expect(said(change('approval.when', 'changed', { before: 'decimal(${input.amount}) > 500', after: '${input.amount} > 500' }))).toBe('An approval is now needed ${input.amount} > 500. It was needed decimal(${input.amount}) > 500.')
    expect(said(change('row.then', 'changed', { before: 5, after: '5' }))).toMatch(/now "?5"?\. It was 5\./)
  })
})

describe('what comes from the server can be anything', () => {
  test('values that are cut, missing or of a newer format do not break a sentence', () => {
    const odd = [undefined, null, '', 0, -1, true, 'x', [], [null], {}, { max: {} }, { kind: 'dream', id: 5 }, { when: 7 }, [[[]]], { in: {}, behind: null }, { more: {}, less: [] }, 'constructor', '__proto__']
    for (const pair of PAIRS) {
      const [key, kind] = [pair.slice(0, pair.lastIndexOf('.')), pair.slice(pair.lastIndexOf('.') + 1) as StudioChange['kind']]
      for (const before of odd) for (const after of [before, 'y', { a: 1 }]) {
        const text = said(change(key, kind, { before, after }))
        expect(text, `${pair} ${JSON.stringify([before, after])}`).not.toMatch(/studio\.(changes|words|canvas)|\{\{|undefined|\[object|NaN|[\uE000\uE001]/)
      }
    }
  })

  test('a change that this version of the app does not know', () => {
    expect(said(change('dream.colour', 'changed', { before: 1, after: 2 }))).toBe('Something is different that this version of the app has no words for: dream.colour.')
    expect(said(change('step.state', 'changed', { before: 'done', after: 'dreaming' }))).toBe('The case now ends as dreaming. It was done.')
  })

  test('a value cannot write into the sentence', () => {
    const evil = '{{before}} $t(studio.home.title) <b>\uE000before\uE001 $& $1'
    const seen = '{{before}} $t(studio.home.title) <b>[U+E000]before[U+E001] $& $1'
    expect(said(change('agent.title', 'changed', { before: 'old', after: evil }))).toBe(`The title of the agent is now ${seen}. It was old.`)
  })

  test('a long text of which only the changed words came', () => {
    const words = [{ kind: 'gap', text: '' }, { kind: 'same', text: 'at most ' }, { kind: 'removed', text: '500' }, { kind: 'added', text: '800' }, { kind: 'same', text: ' euros' }] as const
    const text = sentenceOf(change('agent.instructions', 'changed', { words: [...words] }), t)
    expect(text).toEqual({ pieces: [{ text: 'The agent is told something else about what it has to do.' }], below: { form: 'text', words: [...words] } })
    expect(said(change('agent.title', 'changed', { words: [...words] }))).toBe('The title of the agent is now …at most 800 euros. It was …at most 500 euros.')
  })

  test('a long value stands below the sentence, and its beginning in it', () => {
    const long = '😀'.repeat(300)
    const sentence = sentenceOf(change('step.with', 'changed', { before: 'x', after: long }), t)
    expect(sentence.below).toEqual({ form: 'text', before: 'x', after: long })
    expect(sentence.pieces.find(({ value }) => value === 'after')!.text).toBe(`${'😀'.repeat(LONGEST_VALUE / 2)}…`)
  })

  test('2,000 changes are said in a moment', () => {
    const all = [...changes.values()].flat().slice(0, 2_000)
    const start = performance.now()
    for (const one of all) sentenceOf(one, t)
    expect(all).toHaveLength(2_000)
    expect(performance.now() - start).toBeLessThan(1_000)
  })
})
