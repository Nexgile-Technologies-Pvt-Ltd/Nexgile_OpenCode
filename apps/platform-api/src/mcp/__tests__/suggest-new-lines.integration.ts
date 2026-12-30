/**
 * #1240 against PostgreSQL: `suggest_spec_change` with a text that has lines of its own beside a quote, with a real turn.
 * Once a person accepts it, a further criterion is a criterion of its own, and never words inside the one before it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { parseTasks } from '@nexgile/spec-model/grammar/spec/tasks'
import * as world from '../../specs/config-tables/__tests__/tables-world.ts'
import { call, clear, closeWorld, good, newDoc, openWorld, orgPath, P, refusal, textOf, turnOf, type Doc, type ToolResult, type Turn } from '../../specs/config-tables/__tests__/tables-world.ts'
import { startSuggestions, suggestionsEnv } from '../../specs/suggestions.ts'

setDefaultTimeout(60_000)
let stop: (() => void) | undefined
beforeAll(async () => {
  await openWorld('newlines')
  stop = startSuggestions(suggestionsEnv(world.w.deps))
}, 120_000)
afterAll(async () => {
  stop?.()
  await closeWorld()
}, 60_000)
beforeEach(clear)

async function writer(skill = 'requirements-writing-rules', chatId?: string): Promise<Turn> {
  const turn = await turnOf(P.editor, chatId ? { chatId } : {})
  const rules = await turn.call('read_skill', { project: 'SHO', skill })
  if (rules.isError) throw new Error(textOf(rules))
  return turn
}
const LAST = 'WHEN case 3 is open THE SYSTEM SHALL close it within 14 days.'
const suggest = (turn: Turn, doc: Doc, text: string, over: Record<string, unknown> = {}) => turn.call('suggest_spec_change', { document: doc.id, kind: 'insert', quote: { exact: LAST }, text, note: 'One more case', ...over })
const accept = (r: ToolResult) => call(P.editor, 'POST', orgPath(`/suggestions/${r.structuredContent!.suggestion.id}/accept`))
const markdownOf = async (doc: Doc) => ((await world.w.t.admin`select markdown from spec_documents where id = ${doc.id}`) as Array<{ markdown: string }>)[0]!.markdown
const criteriaOf = async (doc: Doc) => parseRequirementsMd(await markdownOf(doc)).requirements[0]!.criteria.map((c) => c.id)

describe('a text that goes on in the quoted line', () => {
  // Found in the walk through #1854: "They are read once …" stood behind the sentence that was suggested after it, and "they" was another thing
  test('two sentences for one quote stand in the order they were suggested, whichever is accepted first', async () => {
    for (const last of [false, true]) {
      const doc = await newDoc(3)
      const turn = await writer()
      const made = [await suggest(turn, doc, ' The owner hears of it.'), await suggest(turn, doc, ' They can open it again.')]
      for (const one of last ? made.reverse() : made) good(await accept(one))
      expect(await markdownOf(doc)).toContain(`3. ${LAST} The owner hears of it. They can open it again.`)
    }
  })
})

describe('a text with lines of its own', () => {
  test('a criterion after a quoted one is a criterion of its own once it is accepted', async () => {
    const doc = await newDoc(3)
    const made = await suggest(await writer(), doc, '\n\n4. WHEN a case is closed THE SYSTEM SHALL keep it for ever.\n\n   _Quality target: Keeping times_')
    expect(textOf(made)).toContain('Suggested new lines after the quoted passage')
    expect(await criteriaOf(doc)).toEqual(['1.1', '1.2', '1.3'])
    good(await accept(made))
    expect(await criteriaOf(doc)).toEqual(['1.1', '1.2', '1.3', '1.4'])
    expect(await markdownOf(doc)).toContain(`3. ${LAST}\n\n4. WHEN a case is closed THE SYSTEM SHALL keep it for ever.\n\n   _Quality target: Keeping times_`)
  })

  // Found in #1112: a model began the text with the two signs \n and gave no number, and the document said "…14 days.\nIF the case …" in one criterion
  test('criteria without their numbers, after a line break that the model wrote as two signs, are criteria of their own', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const made = await suggest(turn, doc, '\\nIF the case is locked THEN THE SYSTEM SHALL say who holds it\\nTHE SYSTEM SHALL count the open cases')
    expect(textOf(made)).toContain('Suggested new lines after the quoted passage')
    const next = await suggest(turn, doc, '\nWHEN a case is closed THE SYSTEM SHALL keep it for ever.')
    good(await accept(made))
    good(await accept(next))
    expect(await criteriaOf(doc)).toEqual(['1.1', '1.2', '1.3', '1.4', '1.5', '1.6'])
    expect(await markdownOf(doc)).not.toContain('\\n')
    const section = await suggest(turn, doc, '\\n\\n### Requirement 2: Reports\n\nText.', { quote: undefined, at: 'end' })
    good(await accept(section))
    expect(await markdownOf(doc)).toEndWith('\n\n### Requirement 2: Reports\n\nText.')
  })

  // Found in #1112: "### Requirement 5: Cancel" for a paragraph stayed a paragraph that begins with three number signs
  test('a replacement that begins with a mark makes the block it says, and writes no mark into the words', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    for (const [exact, text] of [
      [LAST, `3. ${LAST.replace('14', '15')}`],
      ['Requirement 1: Order', '### Requirement 1: Order a thing'],
      ['As a buyer, I want to order.', 'As a buyer, I want to order'],
      ['User Story: As a buyer, I want to order', '#### Who asks'],
    ]) good(await accept(await suggest(turn, doc, text!, { kind: 'replace', quote: { exact } })))
    const markdown = await markdownOf(doc)
    expect(markdown).toContain(`\n3. ${LAST.replace('14', '15')}`)
    expect(markdown).toContain('\n### Requirement 1: Order a thing\n\n#### Who asks\n')
    const refused = await suggest(turn, doc, '### Requirement 2: Pay', { kind: 'replace', quote: { exact: 'WHEN case 2 is open THE SYSTEM SHALL close it within 14 days.' } })
    expect([refusal(refused), textOf(refused)]).toEqual(['invalid_input', expect.stringContaining('or a heading')])
  })

  test('a section written under an empty heading after one line break is a section, and its heading stays one', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const made = await suggest(turn, doc, '\nA case is closed in time.\n\n```mermaid\nflowchart LR\n  open --> closed\n```', { quote: { exact: 'Requirements: Limits' } })
    expect(textOf(made)).toContain('Suggested new lines after the quoted passage')
    good(await accept(made))
    expect(await markdownOf(doc)).toStartWith('# Requirements: Limits\n\nA case is closed in time.\n\n```mermaid\nflowchart LR\n  open --> closed\n```\n\n## Requirements\n')
    const mixed = await suggest(turn, doc, ' It tells the owner.\n\n- by mail')
    expect([refusal(mixed), textOf(mixed)]).toEqual(['invalid_input', expect.stringContaining('Begin the text with an empty line')])
  })

  // Found in #1122: the rules that an import wrote for an empty feature began with an empty line and were refused, "The text makes no block to add"
  test('at the end, a text that begins with an empty line is added as any other', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const made = await suggest(turn, doc, '\n \nA case that nobody keeps is closed.\n\n- by the clerk\n', { quote: undefined, at: 'end' })
    expect(textOf(made)).toContain('Suggested')
    good(await accept(made))
    expect(await markdownOf(doc)).toEndWith(`3. ${LAST}\n\nA case that nobody keeps is closed.\n\n- by the clerk\n`)
  })

  // Found in #1123: a drafted plan had "_Requirements: 1.1_" at the margin, below each task, and no work item knew its criteria
  test("a task whose metadata lines stand beside it has them in it, so its requirements and what it waits for are known", async () => {
    const doc = await newDoc(3)
    const [tasks] = (await world.w.t.admin`select id from spec_documents where spec_id = ${doc.specId} and kind = 'tasks'`) as Array<{ id: string }>
    const plan = { ...doc, id: tasks!.id }
    const made = await suggest(await writer('work-item-writing-rules'), plan, '- [ ] 1. Close the cases\n  - After 14 days.\n_Requirements: 1.1, 1.2_\n\n- [ ] 2. Count them\n_Requirements: 1.3_\n_Depends: 1_', { quote: undefined, at: 'end' })
    if (made.isError) throw new Error(textOf(made))
    good(await accept(made))
    expect(parseTasks(await markdownOf(plan)).tasks.map((t) => [t.id, t.requirements, t.depends])).toEqual([
      ['1', ['1.1', '1.2'], []],
      ['2', ['1.3'], ['1']],
    ])
  })

  test('a number that the list has is refused with the next free one, also when it only waits', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const taken = await suggest(turn, doc, '\n3. WHEN x THE SYSTEM SHALL y')
    expect([refusal(taken), textOf(taken)]).toEqual(['invalid_input', expect.stringContaining('Number the new one 4')])
    expect((await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL y')).isError).toBeFalsy()
    const waiting = await suggest(turn, doc, '\n4. WHEN v THE SYSTEM SHALL w')
    expect([refusal(waiting), textOf(waiting)]).toEqual(['invalid_input', expect.stringContaining('Number the new one 5')])
  })

  // Found in #1111: told of a decision, the agent could not write its waiting criteria anew: their numbers were taken by themselves
  test('its own waiting suggestions are written anew with insteadOf: they are withdrawn, and their numbers are free', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const idOf = (r: ToolResult) => r.structuredContent!.suggestion.id as string
    const statusOf = async (id: string) => ((await world.w.t.admin`select status from spec_suggestions where id = ${id}`) as Array<{ status: string }>)[0]!.status
    const lines = await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL y\n5. WHEN v THE SYSTEM SHALL w')
    const words = await suggest(turn, doc, ' It tells the owner.')
    const taken = await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL z')
    expect([refusal(taken), textOf(taken)]).toEqual(['invalid_input', expect.stringContaining('name its id in insteadOf')])

    // a refusal says that the old ones are gone, and the corrected call may name them again
    const passed = await suggest(turn, doc, '\n3. WHEN x THE SYSTEM SHALL z', { insteadOf: [idOf(lines), idOf(words)] })
    expect([refusal(passed), textOf(passed)]).toEqual(['invalid_input', expect.stringContaining('withdrawn already')])
    const anew = await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL z', { insteadOf: [idOf(lines), idOf(words)] })
    expect(anew.isError).toBeFalsy()
    expect(await Promise.all([lines, words].map((r) => statusOf(idOf(r))))).toEqual(['withdrawn', 'withdrawn'])
    const again = await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL say z', { insteadOf: [idOf(anew)] })
    expect(textOf(again)).toContain('It takes the place of the suggestion you made')
    good(await accept(again))
    expect(await criteriaOf(doc)).toEqual(['1.1', '1.2', '1.3', '1.4'])
    expect(await markdownOf(doc)).toContain('4. WHEN x THE SYSTEM SHALL say z')
  })

  test("insteadOf takes nothing of anybody else's back, and nothing that was decided", async () => {
    const doc = await newDoc(3)
    const other = await newDoc(3)
    const turn = await writer()
    const idOf = (r: ToolResult) => r.structuredContent!.suggestion.id as string
    const mine = await suggest(turn, doc, ' It tells the owner.')
    const elsewhere = await suggest(turn, other, ' It tells the owner.')
    const byHand = await call(P.editor, 'POST', orgPath(`/documents/${doc.id}/suggestions`), { kind: 'insert', anchor: { quote: { exact: LAST } }, text: ' By hand.' })
    good(byHand, 201)
    for (const id of [idOf(elsewhere), byHand.body.id as string, crypto.randomUUID()]) {
      const res = await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL y', { insteadOf: [idOf(mine), id] })
      expect([refusal(res), textOf(res)]).toEqual(['invalid_input', expect.stringContaining('is not a suggestion of yours in this document')])
    }
    const colleague = await turnOf(P.owner)
    await colleague.call('read_skill', { project: 'SHO', skill: 'requirements-writing-rules' })
    expect(textOf(await suggest(colleague, doc, '\n4. WHEN x THE SYSTEM SHALL y', { insteadOf: [idOf(mine)] }))).toContain('is not a suggestion of yours')
    // still there: nothing went with a refused call
    good(await accept(mine))
    expect(textOf(await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL y', { insteadOf: [idOf(mine)] }))).toContain('was accepted or rejected meanwhile')
  })

  // Found in #1123: the agent "renumbered" criteria, the numbers stayed as they were, and it said that they were in order
  test('an item keeps its number: a new text for it with another number is refused, and with its own it is the item', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const other = await suggest(turn, doc, `5. ${LAST.replace('14', '7')}`, { kind: 'replace', quote: { exact: `3. ${LAST}` } })
    expect([refusal(other), textOf(other)]).toEqual(['invalid_input', expect.stringContaining('it stays number 3')])
    expect((await world.w.t.admin`select id from spec_suggestions where document_id = ${doc.id}`).length).toBe(0)
    // the quote is without its number, and the text has it
    good(await accept(await suggest(turn, doc, `3. ${LAST.replace('14', '7')}`, { kind: 'replace' })))
    expect(await markdownOf(doc)).toContain(`\n3. ${LAST.replace('14', '7')}\n`)
  })

  test('what has no place of its own is refused, and says how else', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const under = await suggest(turn, doc, '\n   - and tell the owner')
    expect([refusal(under), textOf(under)]).toEqual(['invalid_input', expect.stringContaining('indented under a list item')])
    const two = await suggest(turn, doc, 'WHEN case 3 is open THE SYSTEM SHALL close it within 7 days.\n4. WHEN x THE SYSTEM SHALL y', { kind: 'replace' })
    expect([refusal(two), textOf(two)]).toEqual(['invalid_input', expect.stringContaining('a replacement stays inside the quoted line')])
    expect((await world.w.t.admin`select id from spec_suggestions where document_id = ${doc.id}`).length).toBe(0)
  })

  test('a replacement by the same words is refused: nobody could decide on it', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const same = await suggest(turn, doc, LAST, { kind: 'replace' })
    expect([refusal(same), textOf(same)]).toEqual([expect.stringMatching(/invalid|validation/), expect.stringContaining('nothing would change')])
    expect((await world.w.t.admin`select id from spec_suggestions where document_id = ${doc.id}`).length).toBe(0)
    expect(textOf(await suggest(turn, doc, LAST.replace('14', '7'), { kind: 'replace' }))).toContain('Suggested a change (replace)')
  })

  test('names in backticks are code in the text, whether the quote has the marks or not', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const plain = await suggest(turn, doc, `WHEN case 3 is open THE SYSTEM SHALL close it within \`MAX_DAYS\` days.`, { kind: 'replace' })
    expect(plain.isError).toBeFalsy()
    good(await accept(plain))
    expect(await markdownOf(doc)).toContain('3. WHEN case 3 is open THE SYSTEM SHALL close it within `MAX_DAYS` days.')
    const marked = await suggest(turn, doc, 'close it within **exactly** `CASE_DAYS` days', { kind: 'replace', quote: { exact: 'close it within `MAX_DAYS` days' } })
    expect(marked.isError).toBeFalsy()
    good(await accept(marked))
    // the same words with the same formatting change nothing, however they are quoted
    for (const exact of ['close it within **exactly** `CASE_DAYS` days', 'close it within exactly CASE_DAYS days'])
      expect(textOf(await suggest(turn, doc, 'close it within **exactly** `CASE_DAYS` days', { kind: 'replace', quote: { exact } }))).toContain('nothing would change')
    expect(await markdownOf(doc)).toContain('3. WHEN case 3 is open THE SYSTEM SHALL close it within **exactly** `CASE_DAYS` days.')
  })

  test('words that go on in the quoted line stay in it, and a passage that is not there is refused as before', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const words = await suggest(turn, doc, ' It tells the owner.')
    expect(textOf(words)).toContain('Suggested a change (insert)')
    good(await accept(words))
    expect(await markdownOf(doc)).toContain(`${LAST} It tells the owner.`)
    expect(refusal(await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL y', { quote: { exact: 'not there' } }))).toBe('anchor_not_found')
    expect(refusal(await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL y', { quote: { exact: 'is open THE SYSTEM SHALL close it' } }))).toBe('anchor_ambiguous')
  })
})

describe('a table and a quote of several lines', () => {
  const ROWS = '| Key | Default | For |\n| --- | --- | --- |\n| `batch` | 500 | the size |\n| `wait` | 2 s | the pause |'
  const DESIGN = `# Design Document: Limits\n\n## Overview\n\n- Inputs: the call.\n- Output: \`ok\`.\n\n## Data Models\n\n${ROWS}\n`
  async function design(): Promise<Doc> {
    const { specId } = await newDoc(1, world.project, DESIGN)
    return { id: ((await world.w.t.admin`select id from spec_documents where spec_id = ${specId} and kind = 'design'`) as Array<{ id: string }>)[0]!.id, specId }
  }

  test('a further row is a row once it is accepted, and one that does not fit is refused with what to write', async () => {
    const doc = await design()
    const turn = await writer('design-writing-rules')
    const short = await suggest(turn, doc, '\n| `retries` | 3 |', { quote: { exact: 'the size' } })
    expect([refusal(short), textOf(short)]).toEqual(['invalid_input', expect.stringContaining('the table has 3 columns')])
    const made = await suggest(turn, doc, 'the size |\n| `retries` | 3 | how often', { kind: 'replace', quote: { exact: 'the size' } })
    expect(textOf(made)).toContain('Suggested a change (replace)')
    good(await accept(made))
    expect(await markdownOf(doc)).toContain(ROWS.replace('| the size |', '| the size |\n| `retries` | 3 | how often |'))
  })

  test('a row quoted as the Markdown has it is found, and only its changed cells are marked', async () => {
    const doc = await design()
    const turn = await writer('design-writing-rules')
    const made = await suggest(turn, doc, '| `wait` | 3 s | the pause |', { kind: 'replace', quote: { exact: '| `wait` | 2 s | the pause |' } })
    expect((await world.w.t.admin`select before_text as before, after_text as after from spec_suggestions where document_id = ${doc.id}`)[0]).toEqual({ before: '2', after: '3' })
    const same = await suggest(turn, doc, '| `batch` | 500 | the size |', { kind: 'replace', quote: { exact: '| `batch` | 500 | the size |' } })
    expect([refusal(same), textOf(same)]).toEqual(['invalid_input', expect.stringContaining('nothing would change')])
    // a row comes and one goes beside it: each is that row alone, and words of another row are still found once
    const [retries, more] = ['| `retries` | 3 | how often |', '| `more` | 1 | x |']
    const comes = await suggest(turn, doc, `\n${retries}`, { quote: { exact: 'the size' } })
    const below = await suggest(turn, doc, `\n${more}`, { quote: { exact: 'the pause' } })
    const gone = await suggest(turn, doc, '', { kind: 'delete', text: undefined, quote: { exact: '| `batch` | 500 | the size |' } })
    const said = async (r: ToolResult) => (await world.w.t.admin`select before_text as before, after_text as after from spec_suggestions where id = ${r.structuredContent!.suggestion.id}`)[0]
    expect(await said(comes)).toEqual({ before: '', after: 'retries | 3 | how often' })
    expect(await said(below)).toEqual({ before: '', after: 'more | 1 | x' })
    expect(await said(gone)).toEqual({ before: 'batch\n500\nthe size', after: '' })
    expect(await markdownOf(doc)).toContain(ROWS)
    const waits = await suggest(turn, doc, '`wait` | 4 s | the pause |\n| `x` | 1 | y', { kind: 'replace', quote: { exact: '`wait` | 2 s | the pause' } })
    expect([refusal(waits), textOf(waits)]).toEqual(['invalid_input', expect.stringContaining('waits for a person')])
    for (const r of [made, gone, comes, below]) good(await accept(r))
    expect(await markdownOf(doc)).toContain(`| Key | Default | For |\n| --- | --- | --- |\n${retries}\n| \`wait\` | 3 s | the pause |\n${more}\n`)
  })

  test('two items of a list stay two', async () => {
    const doc = await design()
    const turn = await writer('design-writing-rules')
    const made = await suggest(turn, doc, 'Inputs: the call and its order.\nOutput: `ok` or `late`.', { kind: 'replace', quote: { exact: '- Inputs: the call.\n- Output: `ok`.' } })
    good(await accept(made))
    expect(await markdownOf(doc)).toContain('\n- Inputs: the call and its order.\n- Output: `ok` or `late`.\n')
    const more = await suggest(turn, doc, 'Inputs: a.\nMore: b.\nOutput: c.', { kind: 'replace', quote: { exact: 'Inputs: the call and its order.\nOutput: ok or late.' } })
    expect([refusal(more), textOf(more)]).toEqual(['invalid_input', expect.stringContaining('the quote has 2 lines and the text 3')])
  })
})

// Found in the sixth walk of #1954: Ask again after an answer that had broken off, and a model that called twice, put the whole draft there twice
describe('the same words at the same place once more', () => {
  const idOf = (r: ToolResult) => r.structuredContent!.suggestion.id as string
  const waiting = async (doc: Doc) => ((await world.w.t.admin`select id from spec_suggestions where document_id = ${doc.id} and status = 'pending' order by id`) as Array<{ id: string }>).map((r) => r.id)
  const SECTION = '### Requirement 2: Reports\n\n**User Story:** As a clerk, I want reports, so that I see what is open.'
  /** At the end, as a block after a quote, and in the quoted line. */
  const PLACES: Array<[string, Record<string, unknown>]> = [[SECTION, { quote: undefined, at: 'end' }], ['\n4. WHEN x THE SYSTEM SHALL y', {}], [' It tells the owner.', {}]]

  test('two calls at the same moment, and the next answer of the chat, get the one that waits', async () => {
    for (const [text, over] of PLACES) {
      const doc = await newDoc(3)
      const turn = await writer()
      const both = await Promise.all([suggest(turn, doc, text, over), suggest(turn, doc, text, over)])
      expect(both.map((r) => r.isError ?? false)).toEqual([false, false])
      const [id] = await waiting(doc)
      expect(both.map(idOf)).toEqual([id!, id!])
      expect(both.map(textOf).filter((said) => said.includes('it was not suggested a second time'))).toHaveLength(1)
      const again = await suggest(await writer(undefined, turn.chatId), doc, `${text}\n`, { ...over, note: 'In other words' })
      expect([idOf(again), again.structuredContent!.suggestion.status, textOf(again)]).toEqual([id!, 'pending', expect.stringContaining(`suggestion=${id}`)])
      expect(await waiting(doc)).toEqual([id!])
      good(await accept(again))
      expect((await markdownOf(doc)).split(text.trim()).length).toBe(2)
    }
  })

  test('what counts against the limits of an answer is what it wrote', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    for (let i = 0; i < 3; i++) await suggest(turn, doc, ' It tells the owner.')
    const [row] = (await world.w.t.admin`select turn_writes as writes from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ writes: Record<string, unknown> }>
    expect(JSON.stringify(row!.writes)).toContain('"suggestions":1')
  })

  test('is made anew once the first was rejected or taken back; other words, another place and another chat are other suggestions', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const first = await suggest(turn, doc, ' It tells the owner.')
    good(await call(P.editor, 'POST', orgPath(`/suggestions/${idOf(first)}/reject`)))
    const second = await suggest(turn, doc, ' It tells the owner.')
    expect(idOf(second)).not.toBe(idOf(first))
    const third = await suggest(turn, doc, ' It tells the owner.', { insteadOf: [idOf(second)] })
    expect([idOf(first), idOf(second)]).not.toContain(idOf(third))
    expect(await waiting(doc)).toEqual([idOf(third)])
    const others = [
      await suggest(turn, doc, ' It tells the owner twice.'),
      await suggest(turn, doc, ' It tells the owner.', { quote: { exact: 'WHEN case 1 is open THE SYSTEM SHALL close it within 14 days.' } }),
      await suggest(await writer(), doc, ' It tells the owner.'),
    ]
    expect(others.map((r) => r.isError ?? false)).toEqual([false, false, false])
    expect(await waiting(doc)).toEqual([third, ...others].map(idOf).sort())
  })
})

describe('reading a document in which suggestions wait', () => {
  test('says how many wait, and with suggestions: true what each one says; nothing once they are decided', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    const read = (over: Record<string, unknown> = {}) => turn.call('read_spec_document', { document: doc.id, ...over })
    expect((await read({ suggestions: true })).structuredContent).not.toHaveProperty('pendingSuggestions')
    const one = await suggest(turn, doc, ' It tells the owner.')
    // they are told in the order in which they were made
    world.w.clock.now += 1_000
    await suggest(turn, doc, '\n4. WHEN x THE SYSTEM SHALL y')
    const plain = await read()
    expect(plain.structuredContent!.pendingSuggestions).toEqual({ total: 2 })
    expect(textOf(plain)).toContain('2 suggestions wait in this document and are not in the text above, until somebody accepts or rejects them. Call again with suggestions: true')
    const said = await read({ suggestions: true })
    const { total, suggestions } = said.structuredContent!.pendingSuggestions as { total: number; suggestions: { id: string; after: string }[] }
    expect([total, suggestions.length]).toEqual([2, 2])
    // both are saved in the same moment, so neither is the older one
    const id = one.structuredContent!.suggestion.id as string
    const [own, line] = suggestions.toSorted((a, b) => Number(b.id === id) - Number(a.id === id))
    expect(own).toMatchObject({ id, source: 'agent', before: '', after: ' It tells the owner.' })
    expect(line).toMatchObject({ source: 'agent', before: '', after: expect.stringContaining('WHEN x THE SYSTEM SHALL y') })
    expect(textOf(said)).toContain('Inserts:  It tells the owner.\n</untrusted_suggestion>')
    expect((await read({ offset: 5 })).structuredContent).not.toHaveProperty('pendingSuggestions')
    good(await accept(one))
    expect((await read()).structuredContent!.pendingSuggestions).toEqual({ total: 1 })
  })
})

describe('a heading that stands more than once', () => {
  test('is told from the others by the block beside it, quoted from the Markdown', async () => {
    const doc = await newDoc(3)
    const turn = await writer()
    // the agent's own requirement waits, with a heading of the same words
    const second = await suggest(turn, doc, '### Requirement 2: Keep\n\n**User Story:** As a clerk, I want to keep cases, so that I find them.\n\n#### Acceptance Criteria\n\n1. WHEN a case is closed THE SYSTEM SHALL keep it.', { quote: undefined, at: 'end' })
    expect([textOf(second), second.isError ?? false]).toEqual([expect.stringContaining('Suggested'), false])
    const heading = (over: Record<string, string>) => suggest(turn, doc, '', { kind: 'delete', text: undefined, quote: { exact: '#### Acceptance Criteria', ...over } })
    expect(refusal(await heading({}))).toBe('anchor_ambiguous')
    // a blank line stands between the heading and the list in the Markdown, and one line ending in the document's text
    const made = await heading({ suffix: '\n\n1. WHEN case 1 is open' })
    expect(textOf(made)).toContain('Suggested a change (delete)')
    good(await accept(made))
    expect(await markdownOf(doc)).not.toContain('Acceptance Criteria\n\n1. WHEN case 1')
  })
})
