/**
 * IMP-3 in the web app: the marks of a feature's changing rules on an `EditorState` (each rule's line found by its id
 * or its words, the text of a pending suggestion left out, mapped through edits, the button and its press), their
 * reading (events, a refusal, a failed and a late answer), and the Rules and Rule changes tabs rendered with
 * `react-dom/server` and the real English strings (three states, the filters, "What is live today" without a plan, an
 * empty feature, loading, a failed read, the kill switch; proposals, links, a viewer, a spec without criteria or
 * features, the form).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { EditorState } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { FeatureRuleList, PlatformApiError, RULE_CHANGE_ACTIONS, SpecRuleChangeList, type FeatureRuleView } from '@nexgile/platform-client'
import { parseSpecMarkdown, specSchema, suggestionMark } from '@nexgile/spec-editor'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { en, render, textOf } from '../../__tests__/fixtures'
import { numberedKey, numberProblem, NumberRulesView, rulesWithoutId } from '../NumberRules'
import { filterRules, markWords, placeRules, ruleLabel } from '../model'
import { RuleChangeForm, RuleChangesList, searchRules, type FeatureRulesOption } from '../RuleChangesPanel'
import { RulesList } from '../RulesPanel'
import { markElement, ruleMarksKey, ruleMarksPlugin, setRuleMarks } from '../rule-marks'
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
    liveSince: i === 1 ? '2026-12-01T10:00:00.000Z' : null,
    liveSpec: i === 1 ? { id: id(51), slug: 'receipts', title: 'Receipts' } : null,
    changes: i === 0 ? (o.changes ?? [change()]) : [],
    retired: null,
  }))
  const retired: FeatureRuleView = { ...inText[1]!, id: id(9), ref: 'REQ-PAY-009', text: 'The system shall take cheques.', state: 'retired', inText: false, liveSince: null, liveSpec: null, retired: { at: '2026-11-20T10:00:00.000Z', reason: 'Nobody pays by cheque.', spec: { id: id(52), slug: 'no-cheques', title: 'No cheques' }, replacedBy: { id: id(2), ref: 'REQ-PAY-010', text: 'Wallets' } } }
  return FeatureRuleList.parse({ documentId: id(100), items: [...inText, retired], counts: { live: 3, changing: 1, retired: 1 } })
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
  const setup = (answers: Array<() => Promise<FeatureRuleList>>) => {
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
    const stop = startRuleMarks(editor as never, { orgId: id(1), projectId: id(2), documentId: id(3) }, { api: api as never, t, settleMs: 1, win: null, onEvent: (_o, _p, l) => ((listener = l), () => (listener = null)) })
    return { stop, asked: () => asked, event: () => listener?.({ verb: 'specs.work_item.updated' }), marks: () => ruleMarksKey.getState(state)!.find().length, stopped: () => listener === null }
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
    expect(html).toContain('aria-label="Show REQ-PAY-001 The system shall take cards up to 100 euros. in the text"')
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
    expect(filterRules([], 'today')).toEqual([])
  })

  test('nothing to show, loading, a failed read with Retry, the kill switch without it; no address to link to', () => {
    const none = FeatureRuleList.parse({ documentId: id(100), items: [], counts: { live: 0, changing: 0, retired: 0 } })
    expect(textOf(list({ state: { status: 'ready', value: none } }))).toContain('No rules yet.')
    expect(textOf(list({ state: { status: 'ready', value: { ...rules(), items: rules().items.slice(1, 3) } }, filter: 'retired' }))).toContain('No rule was retired yet.')
    expect(list({ state: { status: 'loading' } })).toContain('aria-busy="true"')
    expect(textOf(list({ state: { status: 'error', error: new TypeError('offline') } }))).toContain('Retry')
    const off = textOf(list({ state: { status: 'error', error: new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'off' }) } }))
    expect(off).toContain('Rule states are turned off.')
    expect(off).not.toContain('Retry')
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
    expect(html).toContain('aria-label="Accept the change of REQ-PAY-001 The system shall take cards up to 100 euros."')
    expect([...html.matchAll(/data-change-(accept|dismiss|edit|remove)=/g)].map((m) => m[1])).toEqual(['accept', 'dismiss', 'edit', 'remove', 'edit', 'remove', 'edit', 'remove'])
    expect(list({}, false)).not.toContain('<button')
    expect(list({}, true, id(200))).toContain('disabled=""')
    expect(textOf(list({ items: [] }))).toContain('No criterion is linked to a rule yet.')
  })

  const form = (o: Partial<Parameters<typeof RuleChangeForm>[0]> = {}) => render(createElement(RuleChangeForm, { criteria: answer().criteria, features: { status: 'ready', value: options(3) }, editing: null, busy: false, error: null, onSave: noop, onCancel: noop, onRetry: noop, ...o }))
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
