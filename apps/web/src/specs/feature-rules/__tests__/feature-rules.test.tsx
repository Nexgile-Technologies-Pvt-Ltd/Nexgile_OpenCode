/**
 * IMP-3 in the web app: the marks of a feature's changing rules on an `EditorState` (each rule's line found by its id
 * or its words, the text of a pending suggestion left out, mapped through edits, the button and its press), their
 * reading (events, a refusal, a failed and a late answer), and the Rules and Rule changes tabs rendered with
 * `react-dom/server` and the real English strings (three states, the filters, "What is live today" without a plan, an
 * empty feature, loading, a failed read, the kill switch; proposals, links, a viewer, a spec without criteria or
 * features, the form).
 *
 * RUL-2: the state of each rule as a symbol and words in the tab and after its line, the numbers, the filter, who may
 * confirm, what a press sends and what a refused one says, and that the marks and the line above the text are one reading.
 * RUL-4: what was decided about a rule that looks wrong, as its mark and in the tab, and the buttons that ask or go on.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { EditorState } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { FeatureRuleList, PlatformApiError, RULE_CHANGE_ACTIONS, SpecRuleChangeList, RULE_FIX_STAGES, type CodeToday, type FeatureRuleCertainty, type FeatureRuleDecision, type FeatureRuleView, type PlatformErrorCode } from '@nexgile/platform-client'
import { parseSpecMarkdown, specSchema, suggestionMark } from '@nexgile/spec-editor'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { countRules, NO_SOURCE_NAMED, RULE_CERTAINTIES, ruleCountsText } from '@nexgile/spec-model/rule-certainty'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CERTAINTY_WORDS, countsWords } from '../certainty'
import { confirmPresses, confirmProblem, mayConfirmRules, RuleCertaintyState, type ConfirmState } from '../RuleCertainty'
import { aboutWords } from '../../open-points/AddPointDialog'
import { aboutOf, type RuleDecisions } from '../RuleDecision'
import { lastRules, rulesChanged } from '../rule-list'
import { numberedKey, numberProblem, NumberRulesView, rulesWithoutId } from '../NumberRules'
import { filterRules, markWords, ruleLabel } from '../model'
import { RuleChangeForm, RuleChangesList, searchRules, type FeatureRulesOption } from '../RuleChangesPanel'
import { RulesList } from '../RulesPanel'
import { markElement, ruleMarksKey, ruleMarksPlugin, setRuleMarks } from '../rule-marks'
import { placeRules } from '../rule-places'
import { ruleMarksOf, startRuleMarks } from '../useRuleMarks'

const noop = () => {}
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const FEATURE = ['# Checkout', '', '## Requirements', '', '- REQ-PAY-001 The system shall take **cards** up to 100 euros.', '- The system shall send a [receipt](https://example.test/receipt).', '', '## Behaviour and rules', '', 'A cart is kept for 7 days.', '', 'A cart is kept for 7 days.', ''].join('\n')

const schema = specSchema('feature')
const opened: string[] = []
const stateOf = (markdown: string) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'feature').doc), plugins: [ruleMarksPlugin((ruleId) => opened.push(ruleId))] })

const LIMIT = { id: id(50), slug: 'raise-the-limit', title: 'Raise the limit' }
const change = (o: Partial<FeatureRuleView['changes'][number]> = {}): FeatureRuleView['changes'][number] => ({ id: id(90), spec: LIMIT, state: 'planned', action: 'change', criterionId: '1.1', wording: 'The system SHALL take cards up to 500 euros.', reason: null, ...o })

/** The rules of the feature as the server lists them, the first one changing, and a retired one. */
function rules(o: { changes?: FeatureRuleView['changes'] } = {}): FeatureRuleList {
  const inText: FeatureRuleView[] = parseFeatureRules(FEATURE).map((r, i) => ({
    id: id(i + 1),
    ref: r.ref,
    text: r.text,
    section: r.section,
    heading: r.heading,
    state: i === 0 ? 'changing' : 'live',
    inText: true,
    certainty: null,
    decision: null,
    tests: null,
    liveSince: i === 1 ? '2026-12-01T10:00:00.000Z' : null,
    liveSpec: i === 1 ? { id: id(51), slug: 'receipts', title: 'Receipts' } : null,
    changes: i === 0 ? (o.changes ?? [change()]) : [],
    retired: null,
  }))
  const retired: FeatureRuleView = { ...inText[1]!, id: id(9), ref: 'REQ-PAY-009', text: 'The system shall take cheques.', state: 'retired', inText: false, liveSince: null, liveSpec: null, retired: { at: '2026-11-20T10:00:00.000Z', reason: 'Nobody pays by cheque.', spec: { id: id(52), slug: 'no-cheques', title: 'No cheques' }, replacedBy: { id: id(2), ref: 'REQ-PAY-010', text: 'Wallets' } } }
  return FeatureRuleList.parse({ documentId: id(100), items: [...inText, retired], counts: { live: 3, changing: 1, retired: 1 }, certainty: null })
}

const certainty = (o: Partial<FeatureRuleCertainty> = {}): FeatureRuleCertainty => ({ state: 'read', reason: null, confirmation: null, evidence: { pieces: 1, unchecked: 0, changed: 0, earlierWording: 0 }, ...o })
const by = (o: Partial<NonNullable<FeatureRuleCertainty['confirmation']>> = {}) => ({ at: '2026-12-21T09:00:00.000Z', by: id(60), byName: 'Ada Editor', text: 'A cart is kept for 5 days.', current: true, ...o })
const NONE = { pieces: 0, unchecked: 0, changed: 0, earlierWording: 0 }

/** The same rules: read, concluded, confirmed, and one with nothing to show. */
function marked(states: FeatureRuleCertainty[] = [certainty(), certainty({ state: 'concluded', reason: 'Two mail templates name it.', evidence: NONE }), certainty({ state: 'confirmed', confirmation: by() }), certainty({ state: 'without_evidence', evidence: NONE })]): FeatureRuleList {
  const list = rules()
  return FeatureRuleList.parse({ ...list, items: list.items.map((r, i) => (r.inText ? { ...r, certainty: states[i]! } : r)), certainty: countRules(states.map((s) => s.state)) })
}

const lineAt = (doc: ProseMirrorNode, pos: number) => doc.resolve(pos).parent.textContent

describe('where a rule is in the text', () => {
  test('by its id, by its words without marks and links, and the same words twice in their order', () => {
    const { doc } = stateOf(FEATURE)
    const placed = placeRules(doc, rules().items.filter((r) => r.inText))
    expect(placed.map((p) => [p.ruleId, lineAt(doc, p.pos)])).toEqual([
      [id(1), 'REQ-PAY-001 The system shall take cards up to 100 euros.'],
      [id(2), 'The system shall send a receipt.'],
      [id(3), 'A cart is kept for 7 days.'],
      [id(4), 'A cart is kept for 7 days.'],
    ])
    expect(placed[2]!.pos).toBeLessThan(placed[3]!.pos)
    // reworded, but the id is the same; other words without an id: no place
    expect(placeRules(doc, [{ id: 'a', ref: 'REQ-PAY-001', text: 'Other words.' }]).map((p) => p.ruleId)).toEqual(['a'])
    expect(placeRules(doc, [{ id: 'a', ref: null, text: 'Other words.' }])).toEqual([])
    expect(placeRules(doc, [])).toEqual([])
  })

  test('a requirement in full depth: its heading, and its criteria by their words below it, whose numbers stand on no line', () => {
    const same = 'WHEN nothing waits THEN THE system SHALL say so.'
    const deep = (n: number, criteria: string[]) => [`### REQ-PAY-00${n}: Part ${n}`, '', '**User Story:** As a clerk, I want it, so that it works.', '', '#### Acceptance Criteria', '', ...criteria.map((c, i) => `${i + 1}. ${c}`), '']
    const text = ['# Checkout', '', '## Requirements', '', ...deep(1, ['WHEN a card is **read** THEN THE system SHALL take it.', same]), ...deep(2, [same, 'THE system SHALL keep it for 7 days.']), '## Rules', '', '- THE system SHALL keep it for 7 days.', `- ${same}`, ''].join('\n')
    const { doc } = stateOf(text)
    const list = parseFeatureRules(text).map((r) => ({ id: `${r.ref ?? 'none'} ${r.text.slice(0, 12)}`, ref: r.ref, text: r.text }))
    expect(list).toHaveLength(8)
    const placed = placeRules(doc, list)
    expect(placed.map((p) => p.ruleId)).toEqual(list.map((r) => r.id))
    expect(placed.map((p) => lineAt(doc, p.pos).slice(0, 26))).toEqual(['REQ-PAY-001: Part 1', 'WHEN a card is read THEN T', 'WHEN nothing waits THEN TH', 'REQ-PAY-002: Part 2', 'WHEN nothing waits THEN TH', 'THE system SHALL keep it f', 'THE system SHALL keep it f', 'WHEN nothing waits THEN TH'])
    // one alone: the criterion of the second requirement, and not the same words before or behind it
    const [only] = placeRules(doc, [{ id: 'a', ref: 'AC-PAY-002.1', text: same }])
    expect(only!.pos).toBe(placed[4]!.pos)
    expect(placeRules(doc, [{ id: 'a', ref: null, text: 'THE system SHALL keep it for 7 days.' }, { id: 'b', ref: 'AC-PAY-003.1', text: same }]).map((p) => p.ruleId)).toEqual(['a'])
    // an id that is written twice, and a criterion that has its own on its line
    const twice = stateOf(['## Requirements', '', ...deep(1, [same]), ...deep(1, [`AC-PAY-001.1: ${same}`]), ''].join('\n')).doc
    expect(placeRules(twice, [{ id: 'a', ref: 'REQ-PAY-001', text: 'Part 1' }, { id: 'b', ref: 'AC-PAY-001.1', text: same }, { id: 'c', ref: 'REQ-PAY-001~2', text: 'Part 1' }, { id: 'd', ref: 'AC-PAY-001.1~2', text: same }]).map((p) => p.ruleId)).toEqual(['a', 'b', 'c', 'd'])
  })

  test('the words a pending suggestion adds are not the rule’s', () => {
    const state = stateOf(FEATURE)
    const [first] = placeRules(state.doc, [{ id: 'a', ref: null, text: 'A cart is kept for 7 days.' }])
    const mark = suggestionMark(schema, 'insert', id(77))
    const next = state.apply(state.tr.insert(first!.pos, schema.text(' Or longer.', [mark])))
    expect(placeRules(next.doc, [{ id: 'a', ref: null, text: 'A cart is kept for 7 days.' }])[0]!.ruleId).toBe('a')
  })
})

describe('the marks', () => {
  const decosOf = (state: EditorState) => ruleMarksKey.getState(state)!.find()

  test('only a changing rule has one; it stays at the end of its line while people type, and goes with the line', () => {
    let state = stateOf(FEATURE)
    expect(decosOf(state)).toEqual([])
    state = state.apply(setRuleMarks(state.tr, ruleMarksOf(rules(), t)))
    const [deco, ...rest] = decosOf(state)
    expect(rest).toEqual([])
    expect(lineAt(state.doc, deco!.from)).toContain('REQ-PAY-001')
    // typed before it and into its line
    const typed = state.apply(state.tr.insertText('!', deco!.from))
    expect(decosOf(typed)[0]!.from).toBe(deco!.from + 1)
    // the document is unchanged by the mark, and it is not an undo step
    expect(state.doc.eq(stateOf(FEATURE).doc)).toBe(true)
    expect(setRuleMarks(state.tr, []).getMeta('addToHistory')).toBe(false)
    const $pos = state.doc.resolve(deco!.from)
    const gone = state.apply(state.tr.delete($pos.before($pos.depth - 1), $pos.after($pos.depth - 1)))
    expect(decosOf(gone)).toEqual([])
    expect(decosOf(state.apply(setRuleMarks(state.tr, [])))).toEqual([])
  })

  test('what they say: the spec, each action, a finished spec, several specs, a long title cut', () => {
    const text = (changes: FeatureRuleView['changes']) => ruleMarksOf(rules({ changes }), t)[0]!.text
    expect(text([change()])).toBe('Will change with Raise the limit')
    expect(text([change({ action: 'replace' })])).toBe('Will be replaced in Raise the limit')
    expect(text([change({ action: 'remove' })])).toBe('Will be removed in Raise the limit')
    expect(text([change({ state: 'finished' })])).toBe('Changed by Raise the limit, not updated here yet')
    expect(text([change(), change({ id: id(91) })])).toBe('Will change with Raise the limit and 1 more spec change')
    expect(text([change(), change({ id: id(91) }), change({ id: id(92) })])).toBe('Will change with Raise the limit and 2 more spec changes')
    expect(text([change({ spec: { ...LIMIT, title: 'x'.repeat(200) } })]).length).toBeLessThan(90)
    expect(markWords([])).toBeNull()
    for (const action of RULE_CHANGE_ACTIONS) expect(text([change({ action })])).not.toContain('specs.rules')
  })

  test('the button: its words, its name for a screen reader, and a press opens its rule without moving the caret', () => {
    const listeners = new Map<string, (e: unknown) => void>()
    const attrs = new Map<string, string>()
    const el = { setAttribute: (k: string, v: string) => attrs.set(k, v), addEventListener: (k: string, f: (e: unknown) => void) => listeners.set(k, f) } as Record<string, unknown>
    const mark = ruleMarksOf(rules(), t)[0]!
    markElement(mark, (ruleId) => opened.push(ruleId), { createElement: (tag: string) => Object.assign(el, { tagName: tag }) } as unknown as Document)
    expect([el.tagName, el.type, el.contentEditable, el.textContent]).toEqual(['button', 'button', 'false', 'Will change with Raise the limit'])
    expect(attrs.get('aria-label')).toBe('Will change with Raise the limit. Show the new wording')
    let prevented = 0
    const event = { preventDefault: () => prevented++ }
    listeners.get('mousedown')!(event)
    listeners.get('click')!(event)
    expect([prevented, opened.at(-1)]).toEqual([2, id(1)])
  })
})

describe('reading the marks', () => {
  const setup = (answers: Array<() => Promise<FeatureRuleList>>, documentId = id(3)) => {
    let state = stateOf(FEATURE)
    const editor = {
      get state() {
        return state
      },
      view: { dispatch: (tr: Parameters<EditorState['apply']>[0]) => (state = state.apply(tr)) },
      isDestroyed: false,
    }
    let asked = 0
    let listener: ((e: { verb: string }) => void) | null = null
    const api = { call: () => answers[Math.min(asked++, answers.length - 1)]!() }
    const stop = startRuleMarks(editor as never, { orgId: id(1), projectId: id(2), documentId }, { api: api as never, t, settleMs: 1, win: null, onEvent: (_o, _p, l) => ((listener = l), () => (listener = null)) })
    return { stop, asked: () => asked, event: () => listener?.({ verb: 'specs.work_item.updated' }), marks: () => ruleMarksKey.getState(state)!.find().length, numbers: () => lastRules(documentId)?.certainty ?? null, stopped: () => listener === null }
  }
  const soon = (ms = 10) => new Promise((r) => setTimeout(r, ms))

  test('when it opens and after an event; several events are one read; nothing after it stopped', async () => {
    const r = setup([async () => rules(), async () => FeatureRuleList.parse({ ...rules(), items: [] })])
    await soon()
    expect([r.asked(), r.marks()]).toEqual([1, 1])
    r.event()
    r.event()
    await soon()
    expect([r.asked(), r.marks()]).toEqual([2, 0])
    r.stop()
    expect(r.stopped()).toBe(true)
  })

  test('a failed read keeps them, a refusal takes them away, a late answer is dropped', async () => {
    const failed = setup([async () => rules(), async () => Promise.reject(new TypeError('offline'))])
    await soon()
    failed.event()
    await soon()
    expect(failed.marks()).toBe(1)
    const refused = setup([async () => rules(), async () => Promise.reject(new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'off' }))])
    await soon()
    refused.event()
    await soon()
    expect(refused.marks()).toBe(0)
    let late: (l: FeatureRuleList) => void = noop
    const slow = setup([() => new Promise((r) => (late = r)), async () => FeatureRuleList.parse({ ...rules(), items: [] })])
    slow.event()
    await soon()
    late(rules())
    await soon()
    expect(slow.marks()).toBe(0)
  })

  test('RUL-2: the line above the text shows the same reading; a press in the Rules tab reads at once; both go when it stops or is refused', async () => {
    const confirmed = marked([1, 2, 3, 4].map(() => certainty({ state: 'confirmed', confirmation: by() })))
    const r = setup([async () => marked(), async () => confirmed, async () => Promise.reject(new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'off' }))], id(4))
    await soon()
    expect([r.marks(), r.numbers()?.confirmed]).toEqual([5, 1])
    rulesChanged(id(99))
    expect(r.asked()).toBe(1)
    rulesChanged(id(4))
    // without the wait of an event
    expect(r.asked()).toBe(2)
    await soon()
    expect(r.numbers()?.confirmed).toBe(4)
    r.event()
    await soon()
    expect([r.marks(), r.numbers()]).toEqual([0, null])
    r.stop()
    rulesChanged(id(4))
    expect(r.asked()).toBe(3)
  })
})

describe('the Rules tab', () => {
  const list = (o: Partial<Parameters<typeof RulesList>[0]> = {}) => render(createElement(RulesList, { state: { status: 'ready', value: rules() }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: (s) => `/s/${s.slug}`, onFilter: noop, onShow: noop, onRetry: noop, ...o }))
  const shown = (html: string) => [...html.matchAll(/data-rule-state="([^"]+)"/g)].map((m) => m[1])

  test('a live, a changing and a retired rule, each with what it needs', () => {
    const html = list()
    expect(shown(html)).toEqual(['changing', 'live', 'live', 'live', 'retired'])
    const text = textOf(html)
    expect(text).toContain('The system shall take cards up to 100 euros.')
    expect(text).toContain('Raise the limit')
    expect(text).toContain('Planned: not in the code yet')
    expect(text).toContain('New wording, from criterion 1.1:')
    expect(text).toContain('The system SHALL take cards up to 500 euros.')
    expect(text).toMatch(/Live since .*2026/)
    expect(text).toContain('Retired rules')
    expect(text).toMatch(/Retired on .*2026/)
    expect(text).toContain('Reason: Nobody pays by cheque.')
    expect(text).toContain('In its place: REQ-PAY-010')
    expect(html).toContain('href="/s/raise-the-limit"')
    // a way back to its line, for the marked rule only
    expect(html.match(/data-rule-show=/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Show in the text: REQ-PAY-001 The system shall take cards up to 100 euros."')
    for (const label of ['All rules (5)', 'What is live today (4)', 'Changing (1)', 'Retired (1)']) expect(text).toContain(label)
  })

  test('What is live today: the text as it holds, and nothing that is planned', () => {
    const html = list({ filter: 'today' })
    const text = textOf(html)
    expect(shown(html)).toEqual(['changing', 'live', 'live', 'live'])
    expect(text).toContain('100 euros')
    expect(text).not.toContain('500 euros')
    expect(text).not.toContain('Raise the limit')
    expect(html).not.toContain('data-rule-show')
    expect(text).not.toContain('cheque')
    expect(shown(list({ filter: 'changing' }))).toEqual(['changing'])
    expect(shown(list({ filter: 'retired' }))).toEqual(['retired'])
    // QAL-2: a decision gave a rule other words, and the code was not read for them: live is what it did
    const items = rules().items.filter((r) => r.inText).slice(0, 1)
    const decided = (state: FeatureRuleCertainty['state']) => textOf(list({ filter: 'today', state: { status: 'ready', value: { ...rules(), items: items.map((r) => ({ ...r, text: 'It says 21 days.', certainty: certainty({ state, evidence: { ...NONE, pieces: 1, earlierWording: 1, readText: 'It says 14 days.' } }) })) } } }))
    const said = decided('without_evidence')
    for (const part of ['What is live today (1)', 'It says 14 days.', 'That is what the code did when it was read. The rule says something else now, and nobody has read the code for it:', 'It says 21 days.']) expect(said).toContain(part)
    expect(said.indexOf('It says 14 days.')).toBeLessThan(said.indexOf('It says 21 days.'))
    // a person says that it is right: then it is these words that hold
    expect(decided('confirmed')).not.toContain('It says 14 days.')
    expect(filterRules([], 'today')).toEqual([])
  })

  test('nothing to show, loading, a failed read with Retry, the kill switch without it; no address to link to', () => {
    const none = FeatureRuleList.parse({ documentId: id(100), items: [], counts: { live: 0, changing: 0, retired: 0 }, certainty: null })
    expect(textOf(list({ state: { status: 'ready', value: none } }))).toContain('No rules yet.')
    expect(textOf(list({ state: { status: 'ready', value: { ...rules(), items: rules().items.slice(1, 3) } }, filter: 'retired' }))).toContain('No rule was retired yet.')
    expect(list({ state: { status: 'loading' } })).toContain('aria-busy="true"')
    expect(list({ state: { status: 'error', error: new TypeError('offline') } })).toMatch(/>Try again<\/button>/)
    const off = textOf(list({ state: { status: 'error', error: new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'off' }) } }))
    expect(off).toContain('Rule states are turned off.')
    expect(off).not.toContain('Try again')
    expect(list({ hrefOf: () => null })).not.toContain('<a ')
    expect(list({ selectedRule: id(1) })).toContain('aria-current="true"')
  })

  test('a criterion that is gone, a removal, a rule whose line was deleted, markup in the words shown as words', () => {
    const texts = (c: Partial<FeatureRuleView['changes'][number]>) => textOf(list({ state: { status: 'ready', value: rules({ changes: [change(c)] }) } }))
    expect(texts({ wording: null })).toContain('The spec no longer has this criterion.')
    expect(texts({ action: 'remove', reason: 'Not used' })).toContain('It will be removed.')
    expect(texts({ action: 'replace' })).toContain('Replaced by criterion 1.1:')
    const evil = rules({ changes: [change({ wording: '<img src=x onerror=alert(1)>' })] })
    expect(list({ state: { status: 'ready', value: evil } })).not.toContain('<img')
    const left = rules()
    left.items[0]!.inText = false
    expect(textOf(list({ state: { status: 'ready', value: left } }))).toContain('Its line is not in the text any more')
    expect(list({ state: { status: 'ready', value: left } })).not.toContain('data-rule-show')
  })
})

describe('RUL-2: how far a rule can be relied on', () => {
  const list = (o: Partial<Parameters<typeof RulesList>[0]> = {}) => render(createElement(RulesList, { state: { status: 'ready', value: marked() }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: () => null, onFilter: noop, onOnlyNotConfirmed: noop, onShow: noop, onRetry: noop, ...o }))
  const IDLE: ConfirmState = { busy: [], problems: {}, said: null }
  const confirm = (o: Partial<ConfirmState> = {}) => ({ state: { ...IDLE, ...o }, onPress: noop })
  const statesIn = (html: string) => [...html.matchAll(/data-rule-certainty="([^"]+)"/g)].map((m) => m[1])
  const refs = (html: string) => [...html.matchAll(/data-rule="([^"]+)"/g)].map((m) => m[1])
  const one = (c: FeatureRuleCertainty, isMarked = true) => render(createElement(RuleCertaintyState, { certainty: c, marked: isMarked, date: (iso) => iso.slice(0, 10) }))

  test('each state has its own symbol, its own word and its own sentence, and the symbol is not read out', () => {
    for (const part of ['symbol', 'word', 'sentence'] as const) expect(new Set(RULE_CERTAINTIES.map((s) => (part === 'symbol' ? CERTAINTY_WORDS[s].symbol : en(CERTAINTY_WORDS[s][part])))).size).toBe(5)
    for (const state of RULE_CERTAINTIES) {
      const html = one(certainty({ state, ...(state === 'confirmed' ? { confirmation: by() } : {}) }))
      expect(html).toContain(`<span aria-hidden="true">${CERTAINTY_WORDS[state].symbol}</span>`)
      expect(textOf(html)).toContain(en(CERTAINTY_WORDS[state].sentence))
    }
  })

  test('the numbers are the server’s, in the words agents are given, with what has no evidence when there is any', () => {
    const counts = marked().certainty!
    const words = countsWords(counts)
    expect(en(words.key, words.values)).toBe('4 rules: 1 read, 1 concluded, 1 confirmed, 1 with no code named')
    for (const c of [counts, { read: 30, concluded: 9, observed: 0, confirmed: 3, withoutEvidence: 0 }, { read: 0, concluded: 0, observed: 0, confirmed: 1, withoutEvidence: 0 }, { read: 0, concluded: 0, observed: 7, confirmed: 2, withoutEvidence: 0 }, { read: 1, concluded: 0, observed: 7, confirmed: 2, withoutEvidence: 3 }]) expect(en(countsWords(c).key, countsWords(c).values)).toBe(ruleCountsText(c))
    expect(textOf(list())).toContain('4 rules: 1 read, 1 concluded, 1 confirmed, 1 with no code named')
    const isNew = { read: 0, concluded: 8, observed: 0, confirmed: 2, withoutEvidence: 1 }
    const said = (c: typeof isNew) => en(countsWords(c, true).key, countsWords(c, true).values)
    expect([said(isNew), said({ ...isNew, withoutEvidence: 0 })]).toEqual(['11 rules: 8 concluded, 2 confirmed, 1 neither', '10 rules: 8 concluded, 2 confirmed'])
    expect(textOf(list({ state: { status: 'ready', value: { ...marked(), certainty: isNew, withoutCode: true } } }))).toContain('11 rules: 8 concluded, 2 confirmed, 1 neither')
  })

  test('why, who and when, the words of an earlier wording, and what the code says since', () => {
    expect(statesIn(list())).toEqual(['read', 'concluded', 'confirmed', 'without_evidence'])
    expect(textOf(list())).toContain('Why: Two mail templates name it.')
    expect(textOf(one(certainty({ state: 'confirmed', confirmation: by() })))).toContain('By Ada Editor on 2026-12-21')
    // DBR-10: a rule of a program whose source is lost says that it was only seen, and what was seen
    const seen = one(certainty({ state: 'observed', reason: 'On the screen “New invoice”, the value “1000000” was refused.' }))
    expect(textOf(seen)).toContain('Seen on a screen: the source of the program is lost')
    expect(textOf(seen)).toContain('What was seen: On the screen “New invoice”, the value “1000000” was refused.')
    expect(textOf(seen)).not.toContain('Why:')
    // an account that was deleted, or a person of another organisation: no name and no gap
    expect(textOf(one(certainty({ state: 'confirmed', confirmation: by({ by: null, byName: null }) })))).toContain('On 2026-12-21')
    const earlier = textOf(one(certainty({ state: 'without_evidence', confirmation: by({ current: false }), evidence: { pieces: 2, unchecked: 0, changed: 0, earlierWording: 2 } })))
    // QAL-2: somebody looked, for other words: "no evidence" alone would hide that
    for (const part of ['Its words changed after its lines of code were read', 'Confirmed in an earlier wording', 'A cart is kept for 5 days.', 'By Ada Editor', '2 places in the code were named for an earlier wording']) expect(earlier).toContain(part)
    expect(textOf(one(certainty({ state: 'without_evidence', confirmation: null, evidence: NONE })))).toContain('No code named for it')
    const words = certainty({ state: 'without_evidence', evidence: { ...NONE, pieces: 1, earlierWording: 1, readText: 'A cart is kept for 5 days.' } })
    expect(textOf(one(words))).toContain('When its code was read, the rule said “A cart is kept for 5 days.”. Nobody has read the code for the words it has now.')
    expect(textOf(one({ ...words, state: 'confirmed', confirmation: by() }))).not.toContain('A cart is kept for 5 days.')
    const reworded = rules()
    reworded.items = [{ ...reworded.items[1]!, decision: null, changes: [], state: 'live', certainty: certainty({ state: 'without_evidence', evidence: { ...NONE, pieces: 2, earlierWording: 2 } }) }]
    reworded.certainty = { read: 1, concluded: 0, observed: 0, confirmed: 0, withoutEvidence: 1 }
    expect(ruleMarksOf(reworded, t).map((m) => m.text)).toEqual(['words changed'])
    const moved = textOf(one(certainty({ evidence: { pieces: 3, unchecked: 1, changed: 2, earlierWording: 0 } })))
    expect(moved).toContain('The code of 2 places changed since it was read.')
    expect(moved).toContain('1 place in the code is not compared with its file yet.')
    // DPH-4: a rule that a file says is not one that nobody asked for; and that no source was named is said in the reader's language
    const told = certainty({ state: 'without_evidence', evidence: { ...NONE, told: 2 } })
    expect(textOf(one(told))).toContain('◆ A source says it. No code is named for it')
    // in the text the mark of its sources stands there already, and says so
    expect(ruleMarksOf({ ...reworded, items: [{ ...reworded.items[0]!, certainty: told }] }, t)).toEqual([])
    const unnamed = textOf(one(certainty({ state: 'concluded', reason: 'Der Agent hat keine Quelle dafür genannt.', evidence: NONE })))
    expect(unnamed).toContain('The agent named no source for it.')
    expect(unnamed).not.toContain('Why:')
    // #2287: a source stands beside it and says less: that is said, and not that nobody read it in a code that may not be there yet
    const further = (evidence: Partial<FeatureRuleCertainty['evidence']>) => textOf(one(certainty({ state: 'concluded', reason: 'The brief names no day.', evidence: { ...NONE, ...evidence } })))
    expect(further({ told: 1 })).toContain('≈ Concluded: it goes further than its source')
    expect(further({ told: 1 })).toContain('Why: The brief names no day.')
    for (const evidence of [{}, { told: 1, pieces: 1 }]) expect(further(evidence)).toContain('≈ Concluded, not read in the code')
    // #2231: in a project without code "no code named" stood beside every criterion that a person wrote
    const isNew = (o: Partial<FeatureRuleCertainty>) => textOf(render(createElement(RuleCertaintyState, { certainty: certainty({ evidence: NONE, ...o }), marked: true, withoutCode: true, date: String })))
    expect(isNew({ state: 'without_evidence' })).toBe('○ Neither concluded nor confirmed, and no source is named for it')
    expect(isNew({ state: 'without_evidence', evidence: { ...NONE, told: 1 } })).toBe('◆ A source says it. Nobody confirmed it yet')
    expect(isNew({ state: 'concluded', reason: 'The brief names no day.' })).toBe('≈ Concluded by the agent Why: The brief names no day.')
    for (const state of RULE_CERTAINTIES.filter((s) => s !== 'read' && s !== 'observed')) expect(isNew({ state })).not.toContain('code')
    const both = [certainty({ state: 'without_evidence', evidence: NONE }), certainty({ state: 'concluded', evidence: NONE })].map((c, i) => ({ ...reworded.items[0]!, id: `r${i}`, certainty: c }))
    expect(ruleMarksOf({ ...reworded, items: both }, t).map((m) => m.text)).toEqual(['no code named', 'concluded'])
    expect(ruleMarksOf({ ...reworded, items: both, withoutCode: true }, t).map((m) => m.text)).toEqual(['concluded'])
    // DBR-7: read in a test alone, in a test beside the code, and a test that somebody switched off since
    const inTest = (evidence: Partial<FeatureRuleCertainty['evidence']>) => textOf(one(certainty({ evidence: { pieces: 1, unchecked: 0, changed: 0, earlierWording: 0, ...evidence } })))
    expect(inTest({ tests: 1, testsOff: 0 })).toContain('Only a test says this. No line of the code it checks is named.')
    expect(inTest({ pieces: 2, tests: 1, testsOff: 0 })).not.toContain('Only a test')
    // lines of the code that were named for an earlier wording: the server says that only the test is left
    expect(inTest({ pieces: 2, earlierWording: 1, tests: 1, testsOff: 0, onlyTests: true })).toContain('Only a test says this.')
    const switchedOff = inTest({ tests: 1, testsOff: 1 })
    expect(switchedOff).toContain('1 test named for this rule is switched off. It shows nothing.')
    expect(switchedOff).not.toContain('Only a test')
    expect(inTest({ pieces: 3, tests: 3, testsOff: 2 })).toMatch(/Only a test says this\..*2 tests named for this rule are switched off\./)
    expect(one(certainty({ state: 'concluded', reason: '<img src=x onerror=alert(1)>' }))).not.toContain('<img')
  })

  test('Show what is not confirmed: the rules of the text without a confirmation of their words; a retired rule is none of them', () => {
    expect(refs(list({ onlyNotConfirmed: true }))).toEqual([id(1), id(2), id(4)])
    expect(refs(list({ onlyNotConfirmed: true, filter: 'retired' }))).toEqual([])
    const all = marked([1, 2, 3, 4].map(() => certainty({ state: 'confirmed', confirmation: by() })))
    expect(textOf(list({ state: { status: 'ready', value: all }, onlyNotConfirmed: true }))).toContain('A person confirmed every rule shown here.')
    // reworded since: it is back in the list
    const reworded = marked([certainty({ state: 'confirmed', confirmation: by() }), certainty({ state: 'without_evidence', confirmation: by({ current: false }), evidence: NONE }), certainty(), certainty()])
    expect(refs(list({ state: { status: 'ready', value: reworded }, onlyNotConfirmed: true }))).toEqual([id(2), id(3), id(4)])
  })

  test('a feature nobody said anything of shows no state, no numbers and no filter, only the way to confirm', () => {
    const plain = marked([1, 2, 3, 4].map(() => certainty({ state: 'without_evidence', evidence: NONE })))
    const html = list({ state: { status: 'ready', value: plain }, onlyNotConfirmed: true, confirm: confirm() })
    expect(statesIn(html)).toEqual([])
    expect(html).not.toContain('data-rules-counts')
    expect(html).not.toContain('data-rules-not-confirmed')
    expect(refs(html)).toHaveLength(5)
    expect(html.match(/data-rule-confirm="confirm"/g)).toHaveLength(4)
    expect(ruleMarksOf(plain, t).map((m) => m.certainty)).toEqual([undefined])
    // the switch off: nothing at all
    const off = list({ state: { status: 'ready', value: rules() }, confirm: confirm() })
    for (const part of ['data-rule-certainty', 'data-rule-confirm', 'data-rules-counts', 'data-rules-not-confirmed']) expect(off).not.toContain(part)
  })

  test('Confirm for a rule that is not, Take back for one that is; a reader has neither; a retired rule has none', () => {
    const html = list({ confirm: confirm() })
    expect([...html.matchAll(/data-rule-confirm="([^"]+)"/g)].map((m) => m[1])).toEqual(['confirm', 'confirm', 'take-back', 'confirm'])
    expect(html).toContain('aria-label="Confirm that this is right: REQ-PAY-001 The system shall take cards up to 100 euros."')
    expect(html).toContain('aria-label="Take back the confirmation of A cart is kept for 7 days."')
    expect(list()).not.toContain('data-rule-confirm="')
    expect(html.match(/data-rule-show=/g)).toHaveLength(4)
    expect(list({ confirm: confirm({ busy: [id(2)] }) }).match(/aria-disabled="true"/g)).toHaveLength(1)
    expect(textOf(list({ confirm: confirm({ said: { key: 'specs.rules.confirm.done', values: { rule: 'REQ-PAY-001' } } }) }))).toContain('Confirmed: REQ-PAY-001')
    const failed = list({ confirm: confirm({ problems: { [id(2)]: { key: 'specs.rules.confirm.reworded' } } }) })
    expect(failed.match(/data-rule-confirm-problem=/g)).toHaveLength(1)
    expect(textOf(failed)).toContain('Somebody changed the words of this rule.')
  })

  test('rules pressed one after the other, while the first is still being stored, are all confirmed; the same one is sent once', async () => {
    const sent: string[] = []
    const open: Array<(error?: Error) => void> = []
    const client = { call: (_route: string, { params }: { params: { ruleId: string } }) => (sent.push(params.ruleId), new Promise<void>((done, fail) => open.push((e) => (e ? fail(e) : done())))) }
    let state = IDLE
    let read = 0
    const press = confirmPresses(client as never, { orgId: 'o', documentId: 'd' }, async () => void read++, (next) => (state = next(state)))
    const [a, b, c] = marked().items
    const all = [press(a!), press(b!), press(a!), press(c!)]
    expect(sent).toEqual([a!.id, b!.id, c!.id])
    expect(state.busy).toEqual([a!.id, b!.id, c!.id])
    open[1]!(new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details: { reason: 'reworded' } }))
    open[0]!()
    open[2]!()
    await Promise.all(all)
    expect([state.busy, read]).toEqual([[], 3])
    // what went wrong stays at its rule until that rule is pressed again
    expect(state.problems).toEqual({ [b!.id]: { key: 'specs.rules.confirm.reworded' } })
    void press(b!)
    expect(state.problems).toEqual({})
  })

  test('who may confirm: who edits the document, also while it is approved; nobody through a share', () => {
    expect(mayConfirmRules({ allowed: ['document.read', 'document.edit'] })).toBe(true)
    expect(mayConfirmRules({ allowed: ['document.read', 'document.suggest'] })).toBe(false)
    expect(mayConfirmRules({ allowed: ['document.read', 'suggestion.decide'], locked: true })).toBe(true)
    expect(mayConfirmRules({ allowed: ['document.read', 'suggestion.decide'] })).toBe(false)
    expect(mayConfirmRules({ allowed: ['document.edit'], shared: true })).toBe(false)
  })

  test('a refused press says why', () => {
    const refused = (status: number, code: PlatformErrorCode, reason?: string) => confirmProblem(new PlatformApiError({ status, code, message: 'no', ...(reason ? { details: { reason } } : {}) })).key
    expect(refused(409, 'conflict', 'reworded')).toBe('specs.rules.confirm.reworded')
    expect(refused(409, 'conflict', 'not_in_text')).toBe('specs.rules.confirm.notInText')
    expect(refused(403, 'feature_disabled')).toBe('specs.rules.confirm.off')
    expect(en(refused(403, 'forbidden'))).not.toContain('specs.')
  })

  test('the marks in the text: each rule’s word after its line, before what is planned, named in full for a screen reader', () => {
    const marks = ruleMarksOf(marked(), t)
    expect(marks.map((m) => [m.rule.id, m.certainty, m.text])).toEqual([
      [id(1), 'read', 'read'],
      [id(1), undefined, 'Will change with Raise the limit'],
      [id(2), 'concluded', 'concluded'],
      [id(3), 'confirmed', 'confirmed'],
      [id(4), 'without_evidence', 'no code named'],
    ])
    expect(marks[2]!.label).toBe('Concluded, not read in the code. Show the rule')
    // DPH-4: of a page without code, nobody is sent to the code
    const unnamed = marked()
    unnamed.items = unnamed.items.map((item) => (item.id === id(2) ? { ...item, certainty: { ...item.certainty!, reason: NO_SOURCE_NAMED.en } } : item))
    expect(ruleMarksOf(unnamed, t)[2]).toMatchObject({ text: 'concluded', label: 'Concluded by the agent. Show the rule' })
    let state = stateOf(FEATURE)
    state = state.apply(setRuleMarks(state.tr, marks))
    const decos = ruleMarksKey.getState(state)!.find()
    expect(decos.map((d) => lineAt(state.doc, d.from))).toEqual(['REQ-PAY-001 The system shall take cards up to 100 euros.', 'REQ-PAY-001 The system shall take cards up to 100 euros.', 'The system shall send a receipt.', 'A cart is kept for 7 days.', 'A cart is kept for 7 days.'])
    const sides = decos.slice(0, 2).map((d) => (d as unknown as { type: { side: number } }).type.side)
    expect(sides[0]).toBeLessThan(sides[1]!)
    const attrs = new Map<string, string>()
    const el = { setAttribute: (k: string, v: string) => attrs.set(k, v), addEventListener: noop } as Record<string, unknown>
    markElement(marks[2]!, noop, { createElement: () => el } as unknown as Document)
    expect([el.textContent, attrs.get('data-rule-certainty'), attrs.get('aria-label')]).toEqual(['≈ concluded', 'concluded', 'Concluded, not read in the code. Show the rule'])
  })
})

describe('Number the rules', () => {
  const show = (over: Partial<Parameters<typeof NumberRulesView>[0]> = {}) => render(createElement(NumberRulesView, { count: 3, busy: false, made: null, problem: null, onNumber: noop, ...over }))

  test('how many rules of the text have no id: a retired one and one with an id do not count', () => {
    expect(rules().items.map((r) => [r.ref, r.inText])).toEqual([['REQ-PAY-001', true], [null, true], [null, true], [null, true], ['REQ-PAY-009', false]])
    expect(rulesWithoutId(rules().items)).toBe(3)
    expect(rulesWithoutId([{ ...rules().items[1]!, inText: false, state: 'retired' }])).toBe(0)
  })
  test('the button, a press under way, what it led to and a failure', () => {
    expect(textOf(show())).toContain('3 rules have no id.')
    expect(textOf(show({ count: 1 }))).toContain('1 rule has no id.')
    expect(textOf(show())).toContain('Number the rules')
    expect(show({ busy: true })).toContain('aria-disabled="true"')
    expect(textOf(show({ made: { numbered: 3, waiting: 0 } }))).toContain('Ids for 3 rules are suggested in the text.')
    expect(textOf(show({ made: { numbered: 0, waiting: 1 } }))).toContain('The id of 1 rule waits in the text already')
    expect(numberedKey({ numbered: 0, waiting: 0 })).toEqual({ key: 'specs.rules.number.nothing' })
    const off = numberProblem(new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'off' }))
    expect(textOf(show({ problem: off }))).toContain(en('specs.rules.number.off'))
    expect(show({ problem: { key: 'specs.project.errors.unexpected', silent: true } })).not.toContain('role="alert"')
  })
})

describe('the Rule changes tab of a spec', () => {
  const item = (o: Record<string, unknown> = {}) => ({ id: id(200), criterionId: '1.1', wording: 'The system SHALL take cards up to 500 euros.', action: 'change', reason: null, status: 'active', rule: { id: id(1), ref: 'REQ-PAY-001', text: 'The system shall take cards up to 100 euros.', section: 'requirements', inText: true }, feature: { id: id(100), name: 'checkout', title: 'Checkout' }, landedAt: null, source: 'person', createdBy: id(5), createdAt: '2026-12-20T10:00:00.000Z', ...o })
  const answer = (o: Record<string, unknown> = {}) => SpecRuleChangeList.parse({ specId: id(50), state: 'planned', finishedAt: null, criteria: [{ id: '1.1', text: 'The system SHALL take cards up to 500 euros.' }], items: [item()], ...o })
  const list = (o: Record<string, unknown> = {}, mayEdit = true, busyId: string | null = null) => render(createElement(RuleChangesList, { list: answer(o), locale: 'en', mayEdit, busyId, hrefOf: (f) => `/f/${f.name}`, onAccept: noop, onRemove: noop, onEdit: noop }))

  test('where the spec stands, in words', () => {
    const line = (o: Record<string, unknown>) => /data-spec-rule-state="[^"]*">([^<]*)</.exec(list(o))![1]!
    expect(line({})).toContain('Planned')
    expect(line({ state: 'in_work' })).toBe('In work: its rules are not in the code yet.')
    expect(line({ state: 'finished', finishedAt: '2026-12-21T10:00:00.000Z' })).toMatch(/^Finished on .*2026/)
    expect(line({ state: 'finished' })).toStartWith('Finished. ')
    expect(line({ state: 'canceled' })).toStartWith('Canceled')
  })

  test('a link, a proposal to accept or dismiss, a criterion that is gone, a landed one; a reader gets no buttons', () => {
    const html = list({ items: [item(), item({ id: id(201), criterionId: '1.1', wording: null, status: 'proposed', source: 'agent', action: 'remove', reason: 'Not used' }), item({ id: id(202), landedAt: '2026-12-22T10:00:00.000Z' }), item({ id: id(203), rule: { ...item().rule, inText: false } })] })
    const text = textOf(html)
    expect(text).toContain('Proposed by the agent')
    expect(text).toContain('(no longer in the document)')
    expect(text).toMatch(/In the feature since .*2026/)
    expect(text).toContain('The rule&#x27;s line is not in the feature any more.'.replace('&#x27;', "'"))
    expect(html).toContain('href="/f/checkout"')
    expect(html).toContain('aria-label="Accept the change of REQ-PAY-001 The system shall take cards up to 100 euros. by criterion 1.1"')
    // two criteria may change the same rule: their buttons have names of their own
    expect(html).toContain(`aria-label="Remove link of criterion ${item().criterionId} to REQ-PAY-001`)
    expect([...html.matchAll(/data-change-(accept|dismiss|edit|remove)=/g)].map((m) => m[1])).toEqual(['accept', 'dismiss', 'edit', 'remove', 'edit', 'remove', 'edit', 'remove'])
    expect(list({}, false)).not.toContain('<button')
    expect(list({}, true, id(200))).toContain('disabled=""')
    expect(textOf(list({ items: [] }))).toContain('No criterion is linked to a rule yet.')
  })

  test('a criterion of the draft that nobody accepted yet says so, whether its link was accepted or not', () => {
    const drafted = { wording: 'The system SHALL take cards up to 900 euros.' }
    const html = list({ items: [item(drafted), item({ ...drafted, id: id(201), criterionId: '2.1', status: 'proposed', source: 'agent' }), item({ id: id(202) })] })
    expect(textOf(html).match(/up to 900 euros\. \(not in the document yet\)/g)).toHaveLength(2)
    expect(html.match(/data-criterion-awaited/g)).toHaveLength(2)
  })

  const form = (o: Partial<Parameters<typeof RuleChangeForm>[0]> = {}) => render(createElement(RuleChangeForm, { place: 'rule.change', criteria: answer().criteria, features: { status: 'ready', value: options(3) }, editing: null, busy: false, error: null, onSave: noop, onCancel: noop, onRetry: noop, ...o }))
  const options = (n: number): FeatureRulesOption[] => (n === 0 ? [] : [{ id: id(100), title: 'Checkout', rules: Array.from({ length: n }, (_, i) => ({ id: id(300 + i), ref: i === 0 ? 'REQ-PAY-001' : null, text: `Rule number ${i} of the shop.` })) }])

  test('the form: criteria, rules by feature, the action and the reason; a search once there are many', () => {
    const html = form()
    expect(html).toContain('<optgroup label="Checkout">')
    expect(textOf(html)).toContain('REQ-PAY-001 Rule number 0 of the shop.')
    expect(html).not.toContain('type="search"')
    expect(form({ features: { status: 'ready', value: options(40) } })).toContain('type="search"')
    const editing = form({ editing: answer().items[0]! })
    expect(editing).toContain('data-rule-form="edit"')
    expect(editing).not.toContain('data-rule-field="rule"')
    expect(form({ busy: true })).toContain('disabled=""')
    expect(textOf(form({ error: new PlatformApiError({ status: 422, code: 'limit_reached', message: 'full' }) }))).toContain(en('specs.project.errors.limitReached'))
  })

  test('no feature, no rule, no criterion: it says what to do', () => {
    expect(textOf(form({ features: { status: 'ready', value: options(0) } }))).toContain('This spec changes no feature yet.')
    expect(textOf(form({ features: { status: 'ready', value: [{ id: id(100), title: 'Checkout', rules: [] }] } }))).toContain('have no rules yet')
    expect(textOf(form({ criteria: [] }))).toContain('no acceptance criteria yet')
    expect(form({ features: { status: 'loading' } })).toContain('aria-busy="true"')
  })

  test('the search finds rules by all words, in any order, and caps the menu', () => {
    const many = options(300)
    expect(searchRules(many, 'shop 299').features[0]!.rules).toHaveLength(1)
    expect(searchRules(many, 'req-pay-001').features[0]!.rules.map((r) => r.ref)).toEqual(['REQ-PAY-001'])
    const all = searchRules(many, '')
    expect([all.features[0]!.rules.length, all.more]).toEqual([200, 100])
    expect(searchRules(many, 'nothing like it')).toEqual({ features: [], more: 0 })
    expect(ruleLabel({ ref: null, text: '🧾'.repeat(200) }, 10)).toBe(`${'🧾'.repeat(9)}…`)
  })
})

describe('RUL-4: what was decided about a rule that looks wrong', () => {
  const decision = (o: Partial<FeatureRuleDecision> = {}): FeatureRuleDecision => ({ point: 12, verdict: null, reason: null, byName: null, at: null, changed: false, right: null, stage: null, bug: null, ...o })
  const keep = (o: Partial<FeatureRuleDecision> = {}) => decision({ verdict: 'keep', reason: 'Customers rely on it.', byName: 'Ada Editor', at: '2026-12-21T09:00:00.000Z', ...o })
  const fix = (stage: NonNullable<FeatureRuleDecision['stage']>, o: Partial<FeatureRuleDecision> = {}) => decision({ verdict: 'fix', reason: 'The law', byName: 'Ada Editor', at: '2026-12-21T09:00:00.000Z', right: 'A receipt is sent twice.', stage, bug: 31, ...o })
  const withDecision = (d: FeatureRuleDecision | null, inText = true) => {
    const value = rules()
    value.items = [{ ...value.items[1]!, decision: d, inText }]
    return value
  }
  const all: RuleDecisions = { ask: noop, suggest: noop, busy: null }
  const list = (d: FeatureRuleDecision | null, o: Partial<Parameters<typeof RulesList>[0]> = {}, inText = true) => render(createElement(RulesList, { state: { status: 'ready', value: withDecision(d, inText) }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: () => null, onFilter: noop, onShow: noop, onRetry: noop, decisions: all, place: { orgSlug: 'acme-dev', projectKey: 'NEX' }, ...o }))
  const mark = (d: FeatureRuleDecision | null) => ruleMarksOf(withDecision(d), t).map((m) => m.text)

  test('the mark in the text: in question, why it stays, the bug that changes it; none without a decision', () => {
    expect(mark(null)).toEqual([])
    expect(mark(decision())).toEqual(['In question: OP-12'])
    expect(mark(decision({ verdict: 'unknown' }))).toEqual(['In question: OP-12'])
    expect(mark(keep())).toEqual(['Stays so: Customers rely on it.'])
    expect(mark(fix('bug'))).toEqual(['Will change: BUG-31'])
    expect(mark(fix('no_bug', { bug: null }))).toEqual(['Will change: OP-12'])
    expect(mark(fix('declined'))).toEqual(['Not fixed: BUG-31'])
    expect(mark(fix('wording'))).toEqual(['Needs new words: BUG-31'])
    // the reason was given for other words or other code
    expect(mark(keep({ changed: true }))).toEqual(['Changed since OP-12 was decided'])
    // a long reason is cut, and stays on one line
    const [long] = mark(keep({ reason: `${'😀'.repeat(50)}\n\n${'word '.repeat(40)}` }))
    expect(Array.from(long!).length).toBeLessThan(75)
    expect(long).toMatch(/…$/)
    expect(long).not.toContain('\n')
    // no mark says what is right: the text says what the product does today
    for (const stage of RULE_FIX_STAGES) expect(mark(fix(stage)).join()).not.toContain('sent twice')
  })

  test('the tab says it with the way to the point and the bug, the reason, who and when', () => {
    const stays = list(keep({ changed: true }))
    for (const part of ['It stays as it is: OP-12', 'Reason: Customers rely on it.', 'By Ada Editor on', 'The rule or its code has changed since.']) expect(textOf(stays)).toContain(part)
    expect(stays).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-12"')
    const wrong = list(fix('bug'))
    expect(textOf(wrong)).toContain('Will change: BUG-31 OP-12')
    expect(textOf(wrong)).toContain('What is right: A receipt is sent twice.')
    expect(wrong).toContain('href="/o/acme-dev/specs/NEX/tests/bugs/31"')
    const stages = RULE_FIX_STAGES.map((stage) => /data-rule-stage="">([^<]+)/.exec(list(fix(stage)))![1]!)
    expect(new Set(stages).size).toBe(RULE_FIX_STAGES.length)
    expect(textOf(list(decision()))).toContain('In question: OP-12')
    expect(list(keep({ reason: '<img src=x onerror=alert(1)>' }))).not.toContain('<img')
    expect(list(keep(), { place: null })).not.toContain('<a ')
    // its mark is in the text, so there is a way to it
    expect(list(keep())).toContain('data-rule-show')
  })

  test('a rule that says already what is right is not called what the product does today', () => {
    const right = rules().items[1]!.text
    const said = (stage: NonNullable<FeatureRuleDecision['stage']>) => textOf(list(fix(stage, { right: `  ${right.replace(' ', '  ')} ` })))
    for (const stage of ['bug', 'declined'] as const) {
      expect(textOf(list(fix(stage)))).toContain('This text says what the product does today.')
      expect(said(stage)).not.toContain('what the product does today')
      expect(said(stage)).toContain('what is right')
    }
    // "Will change" is said of a text that still says what the code does; of this one only the code has to follow
    expect(textOf(list(fix('bug')))).toContain('Will change: BUG-31')
    expect(said('bug')).toContain('The code is wrong: BUG-31')
    expect(said('bug')).not.toContain('Will change')
    const mark = (d: FeatureRuleDecision) => ruleMarksOf(withDecision(d), t).map((m) => m.text)
    expect(mark(fix('bug', { right }))).toEqual(['Code is wrong: BUG-31'])
    expect(mark(fix('no_bug', { right, bug: null }))).toEqual(['Code is wrong: OP-12'])
    expect(mark(fix('declined', { right }))).toEqual(['Not fixed: BUG-31'])
  })

  test('QAL-2: "read" is not said of a rule while the code does something else: it was read earlier', () => {
    const today = { why: 'undecided' as const, does: 'more than 45 days late', right: null, differences: [3], openPoint: null, at: null, work: [] }
    const words = (o: Partial<FeatureRuleView>) => {
      const value = rules()
      value.items = [{ ...value.items[0]!, certainty: certainty(), ...o }]
      value.certainty = { read: 1, concluded: 0, observed: 0, confirmed: 0, withoutEvidence: 0 }
      return [ruleMarksOf(value, t)[0]!.text, textOf(render(createElement(RulesList, { state: { status: 'ready', value }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: () => null, onFilter: noop, onShow: noop, onRetry: noop }))).includes('Read earlier in the code')]
    }
    expect(words({})).toEqual(['read', false])
    expect(words({ codeToday: [] })).toEqual(['read', false])
    expect(words({ codeToday: [today] })).toEqual(['read earlier', true])
    expect(words({ codeWrong: { difference: 3, item: null, byName: null, at: '2026-12-21T09:00:00.000Z' } })).toEqual(['read earlier', true])
    // the page still says what the code does: only somebody called it wrong
    expect(words({ codeToday: [{ ...today, why: 'code_is_wrong', does: null, right: 'more than 60 days late' }] })).toEqual(['read', false])
    // what a person confirmed, and what was only concluded, keeps its word
    expect(words({ certainty: certainty({ state: 'concluded', reason: 'By the name' }), codeToday: [today] })).toEqual(['concluded', false])
  })

  test('what a mark in the text is called has the words that stand on it, for whoever presses it by voice', () => {
    const states: Partial<FeatureRuleView>[] = [
      ...RULE_CERTAINTIES.map((state) => ({ certainty: certainty({ state, reason: state === 'concluded' ? 'By the name' : null, evidence: NONE }) })),
      { certainty: certainty({ state: 'concluded', reason: 'Der Agent hat keine Quelle dafür genannt.', evidence: NONE }) },
      { certainty: certainty({ state: 'concluded', evidence: { ...NONE, told: 1 } }) },
      { certainty: certainty({ state: 'without_evidence', evidence: { ...NONE, earlierWording: 2 } }) },
      { certainty: certainty(), codeWrong: { difference: 3, item: 'NEX-12', byName: null, at: '2026-12-21T09:00:00.000Z' } },
      { decision: fix('bug') },
    ]
    for (const one of states) {
      const value = rules()
      value.items = value.items.map((item, i) => (i === 0 ? { ...item, ...one } : item))
      const marks = ruleMarksOf(value, t)
      expect(marks.length).toBeGreaterThan(0)
      for (const { text, label } of marks) expect([label.toLowerCase(), label.toLowerCase().includes(text.toLowerCase())]).toEqual([label.toLowerCase(), true])
    }
  })

  test('QAL-2: a rule whose code a check found wrong names the work item that changes it, and the question; a bug of an open point says it already', () => {
    const wrong = { difference: 3, item: 'NEX-12', byName: 'Ada Editor', at: '2026-12-21T09:00:00.000Z' }
    const withWrong = (o: Partial<FeatureRuleView> = {}) => {
      const value = rules()
      value.items = [{ ...value.items[1]!, codeWrong: wrong, ...o }]
      return value
    }
    const marks = (o?: Partial<FeatureRuleView>) => ruleMarksOf(withWrong(o), t).map((m) => [m.text, m.decision])
    expect(marks()).toEqual([['Code is wrong: NEX-12', 'code']])
    expect(marks({ codeWrong: { ...wrong, item: null } })).toEqual([['Code is wrong: difference 3', 'code']])
    expect(marks({ decision: decision() })).toEqual([['In question: OP-12', 'open'], ['Code is wrong: NEX-12', 'code']])
    expect(marks({ decision: fix('bug') })).toEqual([['Will change: BUG-31', 'fix']])
    expect(marks({ decision: fix('declined') }).map(([text]) => text)).toEqual(['Not fixed: BUG-31', 'Code is wrong: NEX-12'])
    expect(marks({ inText: false })).toEqual([])
    const tab = (o?: Partial<FeatureRuleView>, place: { orgSlug: string; projectKey: string } | null = { orgSlug: 'acme-dev', projectKey: 'NEX' }) =>
      render(createElement(RulesList, { state: { status: 'ready', value: withWrong(o) }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: () => null, onFilter: noop, onShow: noop, onRetry: noop, decisions: all, place }))
    const said = tab()
    expect(textOf(said)).toContain('The code is wrong: NEX-12 Difference 3')
    expect(textOf(said)).not.toContain('Will change')
    for (const part of ['By Ada Editor on', 'The code is wrong and is to be fixed. This text says already what is right.']) expect(textOf(said)).toContain(part)
    for (const href of ['/o/acme-dev/specs/NEX/items/NEX-12', '/o/acme-dev/specs/NEX/differences/3']) expect(said).toContain(`href="${href}"`)
    // the question is answered, so nobody is asked it again; the mark stands in the text, so there is a way to it
    expect(said).not.toContain('data-rule-ask')
    expect(said).toContain('data-rule-show')
    expect(textOf(tab({ codeWrong: { ...wrong, item: null } }))).toContain('The code is wrong, but no bug is filed.')
    expect(tab(undefined, null)).not.toContain('<a ')
  })

  test('QAL-2: what the code does today stands at a rule that a check found to differ, with the way to the question; the window says so before it asks', () => {
    const today = (why: CodeToday['why']): CodeToday => ({ why, does: 'more than 45 days late', right: null, differences: [3], openPoint: null, at: null, work: [] })
    const value = rules()
    const at = (codeToday: CodeToday[]) => render(createElement(RulesList, { state: { status: 'ready', value: { ...value, items: [{ ...value.items[1]!, codeToday }] } }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: () => null, onFilter: noop, onShow: noop, onRetry: noop, decisions: all, place: { orgSlug: 'acme-dev', projectKey: 'NEX' } }))
    expect(textOf(at([today('undecided')]))).toContain('The code does something else today: “more than 45 days late”. Nobody has decided yet which of the two is right (difference 3 on the page “Code and documents”).')
    expect(at([today('undecided')])).toContain('href="/o/acme-dev/specs/NEX/differences/3"')
    expect(at([today('undecided')])).toContain('data-rule-ask')
    // what was decided, the check beside the code and the changed lines have lines of their own in the tab
    for (const why of ['code_is_wrong', 'new_words', 'changed'] as const) expect(at([today(why)])).not.toContain('data-code-today')
    // the window is told what the list knows
    expect(aboutOf({ ...value.items[1]!, codeToday: [today('undecided')] })).toMatchObject({ id: value.items[1]!.id, text: value.items[1]!.text, codeToday: [today('undecided')] })
    const about = (o: Parameters<typeof aboutWords>[0]) => Object.values(aboutWords(o)).map((key) => en(key))
    expect(about({})).toEqual([expect.stringContaining('The document says what the product does today.'), 'What the product does today'])
    for (const why of ['undecided', 'new_words', 'changed'] as const) expect(about({ codeToday: [today(why)] })).toEqual([expect.stringContaining('The code may do something else today than this rule says.'), 'What the rule says'])
    // its words are what the code does, and somebody called that wrong
    expect(about({ codeToday: [{ ...today('code_is_wrong'), right: '60 days' }] })[1]).toBe('What the product does today')
    expect(about({ isAhead: true, codeToday: [today('undecided')] })[0]).toContain('This rule was given other words')
  })

  test('It looks wrong stands at a rule nobody asked about, and again once a kept one has changed; the new words when it is time', () => {
    const buttons = (d: FeatureRuleDecision | null, decisions: RuleDecisions | null = all, inText = true) => [...list(d, { decisions }, inText).matchAll(/data-rule-(ask|suggest-wording)/g)].map((m) => m[1])
    expect(buttons(null)).toEqual(['ask'])
    expect(buttons(null, all, false)).toEqual([])
    expect([buttons(decision()), buttons(keep()), buttons(keep({ changed: true })), buttons(fix('bug'))]).toEqual([[], [], ['ask'], []])
    expect(buttons(fix('wording'))).toEqual(['suggest-wording'])
    for (const none of [null, { ask: null, suggest: null, busy: null }]) for (const d of [null, keep({ changed: true }), fix('wording')]) expect(buttons(d, none)).toEqual([])
    expect(list(null)).toContain('aria-label="It looks wrong: ')
  })
})
