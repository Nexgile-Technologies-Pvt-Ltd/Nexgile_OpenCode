/**
 * SPC-04: how pending suggestions look and are described in every mode, and the records that name who proposed them.
 * Each run has an accessible description ("Suggested insertion by Ben") and a part kind for its underline or
 * strikethrough; each block holding one gets the margin marker; colours follow the presence colours.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import type { Suggestion } from '@nexgile/platform-client'
import { parseSpecMarkdown, proposeBlockSuggestion, proposeSuggestion, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { describeRun, installSuggestionMarks, suggestionAuthorLabel, suggestionColour, suggestionDecorations, suggestionMarksKey } from '../marks-view'
import { createSuggestionRecords, isBehind, NO_RECORDS, RECORDS_MIN_GAP_MS, RECORDS_RETRIES } from '../records'
import { suggestionErrorKey, SUGGESTION_ERROR_KEYS } from '../errors'
import { PlatformApiError } from '@nexgile/platform-client'
import { fakeEditor, fakeTimers, settle } from './fake-editor'

const messages = LOCALE_REGISTRY.en.messages as Record<string, string>
const t = (key: string, values?: Record<string, unknown>) => {
  const text = messages[key]
  if (text === undefined) throw new Error(`no message ${key}`)
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(values?.[k] ?? ''))
}
const KIND: SpecDocumentKind = 'design'
const schema = specSchema(KIND)

function record(id: string, extra: Partial<Suggestion> = {}): Suggestion {
  return {
    id,
    projectId: '01a2273d-97a2-7000-9e62-0000000000a1',
    documentId: '01a2273d-97a2-7000-9e62-0000000000a2',
    authorUserId: '01a2273d-97a2-7000-9e62-0000000000a3',
    authorName: 'Ben',
    source: 'person',
    sourceRef: {},
    kind: 'replace',
    quote: { exact: 'x', prefix: '', suffix: '' },
    beforeText: '',
    afterText: '',
    truncated: false,
    note: null,
    status: 'pending',
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    decisionNote: null,
    answersThreadId: null,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    ...extra,
  }
}

function withSuggestions(): EditorState {
  const doc = schema.nodeFromJSON(parseSpecMarkdown('# Design\n\nThe session expires after 15 minutes.\n\nNothing here.\n', KIND).doc)
  const state = EditorState.create({ schema, doc })
  const tr = state.tr
  let pos = -1
  tr.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes('15 minutes')) pos = p + node.text!.indexOf('15 minutes')
    return pos < 0
  })
  proposeSuggestion(tr, { id: 'ben1', kind: 'replace', from: pos, to: pos + 10, text: '30 minutes' })
  proposeSuggestion(tr, { id: 'agent1', kind: 'delete', from: pos - 6, to: pos - 1 })
  return state.apply(tr)
}

describe('who a suggestion is from', () => {
  test('a person by name; the spec agent; an automation, MCP client or API token by its name, or in general words', () => {
    expect(suggestionAuthorLabel(record('a'), t)).toBe('Ben')
    expect(suggestionAuthorLabel(record('a', { authorName: null }), t)).toBe('someone')
    // SGN-3.3: a tracked change of a Word file
    expect(suggestionAuthorLabel(record('a', { sourceRef: { wordAuthor: 'Bob' } }), t)).toBe('Ben, from Bob in Word')
    expect(suggestionAuthorLabel(record('a', { source: 'agent' }), t)).toBe('the spec agent')
    expect(suggestionAuthorLabel(record('a', { source: 'automation', sourceRef: { automationName: 'Nightly' } }), t)).toBe('automation Nightly')
    // SRC-18: nobody of the organisation wrote it
    expect(suggestionAuthorLabel(record('a', { source: 'automation', sourceRef: { automationName: 'Confluence', publishedPage: true } }), t)).toBe('someone in Confluence')
    // SAG-06: a drift check names its pull request
    expect(suggestionAuthorLabel(record('a', { source: 'automation', sourceRef: { automationName: 'Drift check', driftCheckId: 'd1', prNumber: '12' } }), t)).toBe('the drift check on #12')
    // DPH-1: a requirement of a finished spec, also for a reader who may not open that spec
    expect(suggestionAuthorLabel(record('a', { source: 'automation', sourceRef: { finishedSpecId: 's1', finishedSpec: 'Returns' } }), t)).toBe('the finished spec Returns')
    expect(suggestionAuthorLabel(record('a', { source: 'automation', sourceRef: { finishedSpecId: 's1' } }), t)).toBe('a finished spec')
    expect(suggestionAuthorLabel(record('a', { source: 'automation' }), t)).toBe('an automation')
    expect(suggestionAuthorLabel(record('a', { source: 'mcp' }), t)).toBe('an MCP client')
    expect(suggestionAuthorLabel(record('a', { source: 'api' }), t)).toBe('an API token')
    expect(suggestionAuthorLabel(record('a', { source: 'mcp', sourceRef: { clientName: 'Test client', clientVersion: '1.0' } }), t)).toBe('Test client (MCP)')
    expect(suggestionAuthorLabel(record('a', { source: 'api', sourceRef: { tokenName: 'CI token' } }), t)).toBe('API token CI token')
  })

  test('descriptions name each part; an id without a record is described without a name', () => {
    const lookup = (id: string) => (id === 'ben1' ? record('ben1') : undefined)
    expect(describeRun([{ kind: 'insert', id: 'ben1' }], lookup, t)).toBe('Suggested insertion by Ben')
    expect(describeRun([{ kind: 'delete', id: 'ben1' }, { kind: 'insert', id: 'nobody' }], lookup, t)).toBe('Suggested deletion by Ben; Suggested insertion')
  })

  test('colours are the presence colours of `colourOf` (the same hash and list as the server)', () => {
    expect(suggestionColour('')).toBe('#2563eb')
    expect(suggestionColour('a')).toBe(['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#64748b'][97 % 8])
  })

  test('nobody has a red one: new words that are underlined in red look like a mistake, or like something taken away (QAL-1)', () => {
    const all = new Set(Array.from({ length: 200 }, (_, n) => suggestionColour(`person-${n}`)))
    expect(all.size).toBe(8)
    for (const colour of all) {
      const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16)) as [number, number, number]
      expect([colour, r > 180 && g < 80 && b < 80]).toEqual([colour, false])
    }
  })
})

describe('suggestionDecorations', () => {
  test('every marked run is described and kind-marked; the block gets the margin marker; others none', () => {
    const state = withSuggestions()
    const lookup = (id: string) => (id === 'ben1' ? record('ben1') : id === 'agent1' ? record('agent1', { source: 'agent' }) : undefined)
    const { decorations, ids } = suggestionDecorations(state.doc, lookup, t)
    expect([...ids].sort()).toEqual(['agent1', 'ben1'])
    const found = decorations.find()
    const inline = found.filter((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs.class === 'spec-suggest-part')
    const attrs = inline.map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
    expect(attrs.map((a) => [a['data-suggest-part'], a['aria-description']])).toEqual([
      ['delete', 'Suggested deletion by the spec agent'],
      ['delete', 'Suggested deletion by Ben'],
      ['insert', 'Suggested insertion by Ben'],
    ])
    expect(attrs.every((a) => a.title === a['aria-description'] && /^--spec-suggest-colour: #[0-9a-f]{6}$/.test(a.style ?? ''))).toBe(true)
    const blocks = found.filter((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs.class === 'spec-suggest-block')
    expect(blocks).toHaveLength(1)
    expect(suggestionDecorations(EditorState.create({ schema }).doc, lookup, t).decorations.find()).toEqual([])
  })

  test('UX-1: a block that is a suggestion whole (a wireframe embed proposed or replaced) gives its id, so its record is read, and is marked and described as a whole', async () => {
    const markdown = '# Design\n\nThe sign-in page.\n\n[Sign-in page](/api/v1/orgs/o/attachments/a1){embed}\n\n[Sign-in page](/api/v1/orgs/o/attachments/a2){embed}\n'
    const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, KIND).doc)
    const tr = EditorState.create({ schema, doc }).tr
    const embeds: number[] = []
    tr.doc.descendants((node, pos) => {
      if (node.type.name === 'specEmbed') embeds.push(pos)
      return true
    })
    expect(embeds).toHaveLength(2)
    tr.setNodeAttribute(embeds[0]!, 'suggestion', 'delete:wf1').setNodeAttribute(embeds[1]!, 'suggestion', 'insert:wf1')
    const { decorations, ids } = suggestionDecorations(tr.doc, () => undefined, t)
    expect([...ids]).toEqual(['wf1'])
    const attrsOf = (found: typeof decorations) => found.find().map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
    // the page draws an embed itself: the attributes of its node reach it from here only
    expect(attrsOf(decorations)).toEqual([
      { 'data-suggestion-block': 'delete', 'data-suggestion-id': 'wf1', 'aria-description': 'Suggested deletion', title: 'Suggested deletion' },
      { 'data-suggestion-block': 'insert', 'data-suggestion-id': 'wf1', 'aria-description': 'Suggested insertion', title: 'Suggested insertion' },
    ])
    const named = attrsOf(suggestionDecorations(tr.doc, () => record('wf1', { source: 'agent' }), t).decorations)
    expect(named.map((a) => a['aria-description'])).toEqual(['Suggested deletion by the spec agent', 'Suggested insertion by the spec agent'])
    expect(named.every((a) => /^--spec-suggest-colour: #[0-9a-f]{6}$/.test(a.style ?? ''))).toBe(true)
    // the plugin's state holds it, which the view asks the records for (as for a mark): its record is read
    let reads = 0
    const records = createSuggestionRecords({ list: async () => (reads++, [record('wf1', { source: 'agent' })]), now: () => 10_000 })
    const { editor, view } = fakeEditor(EditorState.create({ schema, doc: tr.doc }))
    installSuggestionMarks(editor as never, { records, t })
    expect([...suggestionMarksKey.getState(view.state)!.ids]).toEqual(['wf1'])
    records.want(suggestionMarksKey.getState(view.state)!.ids)
    await settle()
    expect([reads, records.get('wf1')?.source]).toEqual([1, 'agent'])
  })
})

test('a line that a person suggests below a list item shows the mark that it gets; one of a program or of somebody unknown does not', () => {
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown('# Design\n\n1. Open\n2. Save\n\nWords.\n', KIND).doc) })
  const end = (words: string) => {
    let at = -1
    state.doc.descendants((node, pos) => void (node.isText && node.text === words && (at = pos + words.length)))
    return at
  }
  const tr = state.tr
  proposeSuggestion(tr, { id: 'paragraph', kind: 'insert', from: end('Words.'), to: end('Words.'), text: '\nMore' })
  proposeSuggestion(tr, { id: 'list', kind: 'insert', from: end('Save'), to: end('Save'), text: ' it\nClose\n- Leave' })
  const marks = (source?: Suggestion['source']) => {
    const lookup = (id: string) => (source ? record(id, { source }) : undefined)
    return suggestionDecorations(tr.doc, lookup, t).decorations.find().flatMap((d) => {
      const mark = (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs['data-new-item']
      return mark ? [`${mark} ${tr.doc.textBetween(d.from, d.to)}`] : []
    })
  }
  expect(marks('person')).toEqual(['3. C', '4. L'])
  expect([marks('agent'), marks()]).toEqual([[], []])
})

describe('a whole block with words', () => {
  test('its marked text says who proposed it, so the block is marked without a second description', () => {
    const doc = schema.nodeFromJSON(parseSpecMarkdown('# Design\n', KIND).doc)
    const tr = EditorState.create({ schema, doc }).tr
    const added = (markdown: string) => (parseSpecMarkdown(markdown, KIND).doc.content ?? []).map((json) => schema.nodeFromJSON(json))
    proposeBlockSuggestion(tr, { id: 'words', from: doc.content.size, to: doc.content.size, blocks: added('A new paragraph.\n\n```sql\nselect 1\n```\n') })
    const attrs = suggestionDecorations(tr.doc, () => undefined, t)
      .decorations.find()
      .map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
      .filter((a) => 'data-suggestion-block' in a)
    // the text of a code block takes no marks
    expect(attrs.map((a) => ('aria-description' in a ? a['aria-description'] : 'said by its text'))).toEqual(['said by its text', 'Suggested insertion'])
  })
})

describe('installSuggestionMarks and the records', () => {
  test('unknown ids are read once per gap; new records redraw the descriptions', async () => {
    const timers = fakeTimers()
    let clock = 10_000
    let reads = 0
    let items: Suggestion[] = []
    const records = createSuggestionRecords({ list: async () => (reads++, items), now: () => clock, setTimer: timers.setTimer })
    const { editor, view } = fakeEditor(withSuggestions())
    const off = installSuggestionMarks(editor as never, { records, t })
    // the plugin's view is not created without a DOM: ask as it would
    records.want(suggestionMarksKey.getState(view.state)!.ids)
    await settle()
    expect(reads).toBe(1)
    records.want(['ben1'])
    expect(timers.pending()).toEqual([RECORDS_MIN_GAP_MS])
    items = [record('ben1')]
    clock += RECORDS_MIN_GAP_MS
    timers.run()
    await settle()
    expect(reads).toBe(2)
    expect(records.get('ben1')?.authorName).toBe('Ben')
    expect(records.list().map((r) => r.id)).toEqual(['ben1'])
    expect(records.version()).toBe(1)
    // the same answer again changes nothing
    await records.refresh()
    expect(records.version()).toBe(1)
    // a redraw after the records changed
    view.dispatch(view.state.tr.setMeta(suggestionMarksKey, true))
    const described = suggestionMarksKey.getState(view.state)!.decorations.find().map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs['aria-description'])
    expect(described).toContain('Suggested insertion by Ben')
    off()
    expect(suggestionMarksKey.getState(view.state)).toBeUndefined()
  })

  test('marks that arrive before their record: read again 2, 4, 8, 16 and 32 s later until it is there, then not again', async () => {
    const timers = fakeTimers()
    let clock = 50_000
    let reads = 0
    let items: Suggestion[] = []
    const records = createSuggestionRecords({ list: async () => (reads++, items), now: () => clock, setTimer: timers.setTimer })
    // the server's change reached the page before its record was committed: the first read has no record
    records.want(['mia1'])
    await settle()
    expect(reads).toBe(1)
    expect(timers.pending()).toEqual([RECORDS_MIN_GAP_MS])
    // the document does not change again: the retry alone finds it
    items = [record('mia1', { authorName: 'Mia' })]
    clock += RECORDS_MIN_GAP_MS
    timers.run()
    await settle()
    expect(reads).toBe(2)
    expect(records.get('mia1')?.authorName).toBe('Mia')
    expect(timers.pending()).toEqual([])

    // an id whose record never comes (a suggestion withdrawn meanwhile): five retries, each twice as long, then none
    clock += RECORDS_MIN_GAP_MS
    records.want(['gone1'])
    expect(timers.pending()).toEqual([])
    await settle()
    expect(reads).toBe(3)
    const waits: number[] = []
    for (let i = 0; i < RECORDS_RETRIES; i++) {
      waits.push(...timers.pending())
      clock += timers.pending()[0]!
      timers.run()
      await settle()
    }
    expect(waits).toEqual([2000, 4000, 8000, 16_000, 32_000])
    expect(reads).toBe(3 + RECORDS_RETRIES)
    expect(timers.pending()).toEqual([])
    // the document changing again asks again (once per gap); ids it no longer shows do not
    records.want(['mia1'])
    await settle()
    expect(reads).toBe(3 + RECORDS_RETRIES)
    clock += RECORDS_MIN_GAP_MS
    records.want(['gone1', 'mia1'])
    await settle()
    expect(reads).toBe(4 + RECORDS_RETRIES)
  })

  test('#2288: a change that stands in the text before the list has it is not "nothing waits": the list is behind until it has it, or every read went by', async () => {
    const timers = fakeTimers()
    let clock = 50_000
    let items: Suggestion[] = []
    let told = 0
    const records = createSuggestionRecords({ list: async () => items, now: () => clock, setTimer: timers.setTimer })
    records.subscribe(() => told++)
    // before anything was asked for too
    expect(isBehind(['mia1'], records)).toBe(true)
    records.want(['mia1', 'gone1'])
    await settle()
    expect(isBehind(['mia1'], records)).toBe(true)
    items = [record('mia1', { authorName: 'Mia' })]
    await records.refresh(true)
    expect(isBehind(['mia1'], records)).toBe(false)
    expect(isBehind([], records)).toBe(false)
    // decided meanwhile: its marks may go a moment later
    items = []
    await records.refresh(true)
    expect(isBehind(['mia1'], records)).toBe(false)
    // one that no read ever has: whoever waits hears that it is over, once, and it stays so when the text changes again
    expect(isBehind(['gone1'], records)).toBe(true)
    while (timers.pending().length > 0) {
      clock += timers.pending()[0]!
      timers.run()
      await settle()
    }
    expect([records.gaveUp('gone1'), isBehind(['gone1'], records)]).toEqual([true, false])
    const heard = told
    clock += RECORDS_MIN_GAP_MS
    records.want(['gone1'])
    await settle()
    expect([told, isBehind(['gone1'], records)]).toEqual([heard, false])
    // found after all
    items = [record('gone1')]
    await records.refresh(true)
    expect([records.get('gone1')?.id, isBehind(['gone1', 'mia1'], records)]).toEqual(['gone1', false])
    // who may not read the list is not kept waiting for it
    expect(isBehind(['mia1'], NO_RECORDS)).toBe(false)
  })

  test('#1116: a new id does not wait with an id that is never found', async () => {
    const timers = fakeTimers()
    let clock = 50_000
    let reads = 0
    let items: Suggestion[] = []
    const records = createSuggestionRecords({ list: async () => (reads++, items), now: () => clock, setTimer: timers.setTimer })
    records.want(['gone1'])
    await settle()
    for (let i = 0; i < 3; i++) {
      clock += timers.pending()[0]!
      timers.run()
      await settle()
    }
    expect(timers.pending()).toEqual([16_000])
    // its record is committed a moment after the marks reached the page
    clock += 5_000
    records.want(['gone1', 'mia1'])
    await settle()
    expect(reads).toBe(5)
    items = [record('mia1', { authorName: 'Mia' })]
    expect(timers.pending()).toContain(RECORDS_MIN_GAP_MS)
    clock += RECORDS_MIN_GAP_MS
    timers.run()
    await settle()
    expect(records.get('mia1')?.authorName).toBe('Mia')
    // the timer that was to come later reads nothing more
    expect(reads).toBe(6)
  })

  test('an id asked for while a read runs is read again once it ends, not lost', async () => {
    const timers = fakeTimers()
    let clock = 10_000
    let release: (items: Suggestion[]) => void = () => undefined
    let reads = 0
    const records = createSuggestionRecords({ list: () => (reads++, new Promise<Suggestion[]>(r => (release = r))), now: () => clock, setTimer: timers.setTimer })
    records.want(['a1'])
    records.want(['b1'])
    expect(reads).toBe(1)
    release([record('a1')])
    await settle()
    await settle()
    expect(timers.pending()).toEqual([RECORDS_MIN_GAP_MS])
    clock += RECORDS_MIN_GAP_MS
    timers.run()
    expect(reads).toBe(2)
    release([record('a1'), record('b1')])
    await settle()
    await settle()
    expect(records.get('b1')?.id).toBe('b1')
    expect(timers.pending()).toEqual([])
  })

  test('news that comes while a read runs has them read once more after it; whoever only wants them waits for that read', async () => {
    const answers: ((items: Suggestion[]) => void)[] = []
    const records = createSuggestionRecords({ list: () => new Promise((resolve) => void answers.push(resolve)) })
    void records.refresh()
    void records.refresh()
    answers[0]!([record('ben1', { note: 'before' })])
    await settle()
    expect([answers.length, records.get('ben1')?.note]).toEqual([1, 'before'])
    void records.refresh()
    void records.refresh(true)
    void records.refresh(true)
    answers[1]!([record('ben1', { note: 'before' })])
    await settle()
    answers[2]!([record('ben1', { note: 'after' })])
    await settle()
    expect([answers.length, records.get('ben1')?.note]).toEqual([3, 'after'])
  })

  test('a failed read leaves the records as they were', async () => {
    const records = createSuggestionRecords({ list: () => Promise.reject(new Error('offline')) })
    await records.refresh()
    expect(records.list()).toEqual([])
  })

  test('a first reading that fails is tried again by itself; the second failure says so, and a reading that comes ends it', async () => {
    let clock = 10_000
    let isAway = true
    let told = 0
    const timers = fakeTimers()
    const records = createSuggestionRecords({ list: async () => { if (isAway) throw new Error('offline'); return [record('ben1')] }, now: () => clock, setTimer: timers.setTimer })
    records.subscribe(() => told++)
    await records.refresh()
    // lost by chance, perhaps: nothing is said, and the next try is on its way although the document shows no change
    expect([records.isRead(), records.isUnreadable(), told, timers.pending().length]).toEqual([false, false, 0, 1])
    clock += RECORDS_MIN_GAP_MS
    timers.run()
    await settle()
    expect([records.isRead(), records.isUnreadable(), told]).toEqual([false, true, 1])
    isAway = false
    await records.refresh()
    expect([records.isRead(), records.isUnreadable(), records.list().length]).toEqual([true, false, 1])
    // one that fails later leaves what was read
    isAway = true
    await records.refresh()
    await records.refresh()
    expect([records.isRead(), records.isUnreadable(), records.list().length]).toEqual([true, false, 1])
  })

  test('a list that never comes is not asked for without end', async () => {
    let clock = 10_000
    let reads = 0
    const timers = fakeTimers()
    const records = createSuggestionRecords({ list: () => (reads++, Promise.reject(new Error('offline'))), now: () => clock, setTimer: timers.setTimer })
    await records.refresh()
    for (let i = 0; i < 20; i++) {
      clock += 60_000
      timers.run()
      await settle()
    }
    expect([reads, records.isUnreadable()]).toEqual([1 + RECORDS_RETRIES, true])
  })
})

describe('installSuggestionMarks while the person types (SPC-03 AC8)', () => {
  test('a document without suggestions is not walked again for typing; a suggestion that comes is drawn; one there moves with the text', () => {
    const records = createSuggestionRecords({ list: async () => [], now: () => 10_000 })
    const doc = schema.nodeFromJSON(parseSpecMarkdown('# Design\n\nThe session expires after 15 minutes.\n\nNothing here.\n', KIND).doc)
    const { editor, view } = fakeEditor(EditorState.create({ schema, doc }))
    const off = installSuggestionMarks(editor as never, { records, t })
    const none = suggestionMarksKey.getState(view.state)!
    expect([none.ids.size, none.decorations.find().length]).toEqual([0, 0])
    // typing and deleting: the same state, not a new walk
    view.dispatch(view.state.tr.insertText(' More', 30))
    view.dispatch(view.state.tr.delete(30, 32))
    expect(suggestionMarksKey.getState(view.state)).toBe(none)
    // a suggestion that comes (as a remote change brings it): drawn
    const tr = view.state.tr
    proposeSuggestion(tr, { id: 'ben1', kind: 'insert', from: 12, to: 12, text: 'new ' })
    view.dispatch(tr)
    const drawn = suggestionMarksKey.getState(view.state)!
    expect([...drawn.ids]).toEqual(['ben1'])
    const at = (state: EditorState) => suggestionMarksKey.getState(state)!.decorations.find().map((d) => [d.from, d.to])
    const before = at(view.state)
    // typing before it: its decorations move with the text
    view.dispatch(view.state.tr.insertText('ab', 3))
    expect(at(view.state)).toEqual(before.map(([from, to]) => [from! + 2, to! + 2]))
    off()
  })
})

describe('suggestionErrorKey', () => {
  test('each code has its sentence; anything else is notApplied (with Retry)', () => {
    for (const [code, key] of Object.entries(SUGGESTION_ERROR_KEYS)) {
      expect(suggestionErrorKey(new PlatformApiError({ status: 409, code: code as never, message: code }))).toBe(key)
      expect(messages[key]).toBeString()
    }
    expect(suggestionErrorKey(new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' }))).toBe('specs.suggestions.errors.notApplied')
    expect(suggestionErrorKey(new PlatformApiError({ status: 0, code: 'network', message: 'x' }))).toBe('specs.suggestions.errors.notApplied')
    expect(suggestionErrorKey(new Error('x'))).toBe('specs.suggestions.errors.notApplied')
    expect(messages['specs.suggestions.errors.notApplied']).toBe('This change could not be applied. Try again.')
  })
})
