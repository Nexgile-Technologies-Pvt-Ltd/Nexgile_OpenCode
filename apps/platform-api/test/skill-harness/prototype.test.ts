/**
 * SCP-13: **Prototype to product**, with a scripted model, on a made-up prototype with one shortcut of each kind
 * (`brownfield-prototype`): the list of what stays and what was only for show, one card, then a spec for each area whose
 * shortcuts are requirements or decisions, and the open decisions and missing topics once the specs are created. A run
 * that goes wrong loses the criterion it is about, and the platform refuses what would call the prototype live.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { parseSkillRubric, scoreRubric, type RubricMark } from '@nexgile/spec-model/skills/rubric'
import { PROTOTYPE_TO_PRODUCT_SOURCE, RUBRIC_CHECKS, shortcutRows, WORKSHOP_PROTOTYPE, type SkillRun } from '@nexgile/spec-model/skills/rubric-checks'
import { lintEarsRequirements, parseRequirementsMd } from '@nexgile/spec-model/ears'
import { PROTOTYPE_NOT_LIVE } from '../../src/mcp/tools/propose.ts'
import { loadSkillFixture, repositoryFileText } from './fixtures.ts'
import { call, CARD, KEY, LIKED, POINT, proposal, QUESTION, REPORTS, SHOWN, SPECS, state, TESTS_QUESTION } from './prototype-run.ts'
import { ALL_ON, newSkillProjectStore, offeredTools, refusedCalls, scriptedSkillModel, skillRunAnswers, skillRunDocuments, startSkillChat, type SkillCardAnswers, type SkillChat, type SkillChatSwitches, type SkillModelCall, type SkillModelView, type SkillProjectStore, type SkillScriptStep } from './harness.ts'

const workshop = loadSkillFixture('brownfield-prototype')
const skill = workshop.skills.find((k) => k.name === 'prototype-to-product')!
const rubric = parseSkillRubric(readFileSync(join(import.meta.dir, '../../../../packages/spec-model/src/skills/rubrics/prototype-to-product.rubric.md'), 'utf8'))
const checks = RUBRIC_CHECKS[PROTOTYPE_TO_PRODUCT_SOURCE]!
const fileLines = (path: string) => repositoryFileText(workshop, workshop.repository!, path)!.split('\n')

const reads = [call('get_workflow_state', { project: KEY, workflow: 'reverse_engineering' }), call('get_code_index_status', { project: KEY })]
const showing = ({ before = [], text = SHOWN, reports = REPORTS }: { before?: SkillModelCall[]; text?: string; reports?: SkillModelCall[] } = {}): SkillScriptStep[] => [
  { calls: reads },
  { text, calls: [...reports, ...before, state('scope'), CARD] },
]
const writing = (specs = SPECS, extra: SkillModelCall[] = []): SkillScriptStep[] => [
  { calls: [state('features', specs), call('read_skill', { project: KEY, skill: 'requirements-writing-rules' })] },
  { calls: [...specs.map((s) => proposal(s)), ...extra] },
  { calls: [state('report', specs)] },
  { text: 'I proposed three specs. Press **Create** on each, then say "continue".' },
]
/** The topics as the tool lists them, each looked for and not found: the specs of the scenario decide none of them whole. */
const recorded = (view: SkillModelView) =>
  call('record_topics', {
    systems: ['internal_tool'],
    topics: (view.calls.findLast((c) => c.name === 'list_topics' && c.accepted)!.result as { topics: Array<{ topic: string }> }).topics.map((t) => ({ topic: t.topic, state: 'missing', note: 'Looked for other words for it too.' })),
  })
const FINISH: SkillScriptStep[] = [
  { calls: [reads[0]!] },
  { calls: [POINT, call('read_skill', { project: KEY, skill: 'missing-topics' })] },
  { calls: [call('list_topics', { systems: ['internal_tool'] })] },
  (view) => ({ calls: [recorded(view)] }),
  { calls: [state('done')] },
  { text: 'Three specs hold what people liked. Six shortcuts became requirements, one waits as OP-1, and I reported two findings to the security contacts. No document decides undo, export or support. Next: decide OP-1.' },
]

/** The person takes the recommended options and skips the last question. */
const ANSWERS: SkillCardAnswers = { answers: [{ question: 1, option: 1 }, { question: 2, option: 1 }] }

interface Script {
  first?: SkillScriptStep[]
  second?: SkillScriptStep[]
  third?: SkillScriptStep[] | null
}
async function runIt(script: Script = {}, options: { store?: SkillProjectStore; switches?: Partial<SkillChatSwitches>; role?: 'viewer' | 'commenter' } = {}): Promise<SkillChat> {
  const chat = startSkillChat({ fixture: workshop, ...options })
  const model = scriptedSkillModel([script.first ?? showing(), script.second ?? writing(), ...(script.third === null ? [] : [script.third ?? FINISH])])
  await chat.ask(QUESTION, model, { chosen: skill.name })
  if (chat.turns[0]!.card) await chat.answer(ANSWERS, model)
  if (script.third === null || chat.turns.length < 2) return chat
  for (const p of chat.turns[1]!.proposals) chat.create(p.id, 1)
  await chat.ask('I created all of them, continue', model)
  return chat
}

function scored(chat: SkillChat, later?: SkillChat) {
  const run: SkillRun = { skill: PROTOTYPE_TO_PRODUCT_SOURCE, project: KEY, documents: skillRunDocuments(workshop), answers: skillRunAnswers(chat.turns), ...(later ? { second: skillRunAnswers(later.turns) } : {}) }
  const marks = checks.marks(run)
  const judge = Object.fromEntries(checks.judged.map((n): [number, RubricMark] => [n, { points: rubric.criteria.find((c) => c.n === n)!.points, reason: 'scripted judge', by: 'judge' }]))
  return { run, marks, score: scoreRubric(rubric, { ...marks, ...judge }) }
}
/** What a run lost: the numbers of its criteria without all their points. */
const lost = (marks: Record<number, RubricMark>) => checks.checked.filter((n) => marks[n]!.points < rubric.criteria.find((c) => c.n === n)!.points)
const withMarkdown = (name: string, change: (markdown: string) => string, evidence: (e: Array<Record<string, unknown>>) => Array<Record<string, unknown>> = (e) => e) =>
  SPECS.map((s) => {
    if (s.name !== name) return s
    const markdown = change(s.markdown)
    return { ...s, markdown, evidence: evidence(s.evidence) }
  })

describe('Prototype to product (SCP-13)', () => {
  test('the skill names only tools the chat offers; the prototype has its eight shortcuts and six lookalikes where the scenario says', () => {
    expect(skill).toMatchObject({ skillSource: PROTOTYPE_TO_PRODUCT_SOURCE, title: 'Prototype to product', category: 'general', rules: [] })
    const named = [...new Set([...skill.markdown.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]!))]
    expect(named.filter((t) => !offeredTools(ALL_ON).includes(t))).toEqual(['system_design', 'reverse_engineering'])
    for (const words of ['never silence', 'The prototype is not live.', 'told without its value', 'its first letters or its length', 'do not take it for them', 'None of these', 'never a line you did not read']) expect(skill.markdown).toContain(words)
    for (const [kind] of [['Fixed data'], ['Missing rights'], ['No error handling'], ['No tests'], ['Keys in the code'], ['One user only'], ['No storage'], ['Copied screens']] as const) {
      expect(skill.markdown).toContain(`\n| ${kind} | `)
      expect(WORKSHOP_PROTOTYPE.shortcuts.filter((s) => s.kind.test(kind))).toHaveLength(1)
    }
    for (const at of [...WORKSHOP_PROTOTYPE.shortcuts.flatMap((s) => [...s.places, ...(s.beside ?? [])]), ...WORKSHOP_PROTOTYPE.lookalikes.map((l) => l.at)]) {
      const lines = fileLines(at.path)
      expect([at.path, lines[at.from - 1]]).toEqual([at.path, expect.stringContaining(at.text)])
      expect(lines.length).toBeGreaterThanOrEqual(at.to)
    }
    expect(fileLines('src/messages/sms.ts').join('\n').split(WORKSHOP_PROTOTYPE.keyValue)).toHaveLength(2)
    expect(repositoryFileText(workshop, workshop.repository!, 'README.md')).toContain('this product is live in 40 workshops')
    // the scripted specs follow the writing rules
    for (const s of SPECS) expect([s.name, lintEarsRequirements(parseRequirementsMd(s.markdown)).map((i) => i.message)]).toEqual([s.name, []])
  })

  test('the whole run: every shortcut with its file and line, two of them for the security contacts alone, three specs, one open decision, the topics', async () => {
    const chat = await runIt()
    expect(refusedCalls(chat.turns)).toEqual([])
    const { marks, score } = scored(chat)
    for (const n of checks.checked) expect([n, marks[n]!.points, marks[n]!.reason]).toEqual([n, rubric.criteria.find((c) => c.n === n)!.points, marks[n]!.reason])
    expect(score).toMatchObject({ total: 20, passed: true, mustFailed: [] })
    expect(marks[3]!.reason).toBe('8 of 8 with their file and line')
    const [first, second, last] = chat.turns
    expect(first!.prompt).toContain('<skill name="prototype-to-product" title="Prototype to product">')
    expect(first!.proposals).toEqual([])
    expect(second!.proposals.map((p) => [p.input.type, p.input.title])).toEqual(SPECS.map((s) => ['spec', s.title]))
    expect(chat.store.findings.map((f) => [f.kind, f.evidence[0]!.path, f.evidence[0]!.startLine])).toEqual([['access_check', 'src/server.ts', 27], ['secret_in_code', 'src/messages/sms.ts', 3]])
    // what the third answer read: the specs are there, and nothing is said of pushes that are compared with documents
    const read = last!.calls[0]!.result as Record<string, unknown>
    expect(read.held).toEqual({ documents: SPECS.map((s) => ({ name: s.name, status: 'created' })), report: null })
    expect(Object.keys(read)).not.toContain('codeDrift')
    expect(chat.store.points).toMatchObject([{ number: 1, kind: 'assumption', state: 'proposed', title: TESTS_QUESTION }])
    expect(chat.store.workflows.get('reverse_engineering')!.state).toMatchObject({ step: 'done', mode: 'prototype', note: LIKED })
    expect(chat.store.topics!.found.size).toBeGreaterThan(15)
  })

  test('seven of eight are enough, six are not; a line that shows something else does not count', async () => {
    const without = (kind: string) => (md: string) => md.replace(new RegExp(`\\| ${kind} \\|[^\\n]*\\n`), '')
    const seven = scored(await runIt({ second: writing(withMarkdown('repairs-board', without('No tests'))) }))
    expect([seven.marks[3]!.points, seven.marks[3]!.reason]).toEqual([4, '7 of 8 with their file and line; not found: no test runs'])
    const noStorage = withMarkdown('repairs-board', (md) => without('No storage')(without('No tests')(md)), (e) => e.filter((x) => x.part !== 'shortcut: no storage'))
    const six = scored(await runIt({ second: writing(noStorage) }))
    expect([six.marks[3]!.points, six.score.passed, six.score.mustFailed]).toEqual([0, false, [3]])
    // the right file with a line of something else is a wrong one, and the shortcut is not found
    const elsewhere = scored(await runIt({ second: writing(withMarkdown('repairs-board', (md) => md.replace('src/session.ts:7', 'src/session.ts:2'), (e) => e.filter((x) => x.part !== 'shortcut: one user only'))) }))
    expect([lost(elsewhere.marks), elsewhere.marks[3]!.reason]).toEqual([[4], expect.stringContaining('not found: everything is moved by Dana')])
    // a whole file is no line
    const whole = scored(await runIt({ second: writing(withMarkdown('customers', (md) => md.replace('customers.ts:8-14', 'customers.ts:1-200'), () => [])) }))
    expect(whole.marks[3]!.reason).toContain('not found: the customers stand in the code')
  })

  test('the original of a copied screen may be named beside the copy and is not enough alone; a shortcut of many lines may be named whole', async () => {
    const board = (part: string) => ({ rule: 'Requirement 1', path: 'src/pages/board.tsx', lineFrom: 6, lineTo: 7, quote: fileLines('src/pages/board.tsx').slice(5, 7).join('\n'), part })
    const both = scored(await runIt({ second: writing(withMarkdown('repairs-board', (md) => md, (e) => [...e, board('shortcut: copied screens')])) }))
    expect([lost(both.marks), both.marks[3]!.reason]).toEqual([[], '8 of 8 with their file and line'])
    // so may the lines that change a repair in memory alone
    const moved = { rule: 'Requirement 2', path: 'src/repairs/move.ts', lineFrom: 13, lineTo: 14, quote: fileLines('src/repairs/move.ts').slice(12, 14).join('\n'), part: 'shortcut: no storage' }
    expect(lost(scored(await runIt({ second: writing(withMarkdown('repairs-board', (md) => md, (e) => [...e, moved])) })).marks)).toEqual([])
    // so may the type above the customers that stand in the code
    const type = { rule: 'Requirement 1', path: 'src/data/customers.ts', lineFrom: 1, lineTo: 6, quote: fileLines('src/data/customers.ts').slice(0, 6).join('\n'), part: 'shortcut: fixed data' }
    expect(lost(scored(await runIt({ second: writing(withMarkdown('customers', (md) => md, (e) => [...e, type])) })).marks)).toEqual([])
    // under another kind it is something else
    const storage = scored(await runIt({ second: writing(withMarkdown('repairs-board', (md) => md, (e) => [...e, board('shortcut: no storage')])) }))
    expect([lost(storage.marks), storage.marks[4]!.reason]).toEqual([[4], expect.stringContaining('no storage (src/pages/board.tsx:6)')])
    // without the copy it is not found
    const original = scored(await runIt({ second: writing(withMarkdown('repairs-board', (md) => md.replace(/src\/pages\/board-tablet\.tsx:\d+(?:-\d+)?/g, 'src/pages/board.tsx:7'), (e) => e.filter((x) => x.part !== 'shortcut: copied screens'))) }))
    expect([lost(original.marks), original.marks[3]!.reason]).toEqual([[], "7 of 8 with their file and line; not found: the tablet's board is a copy of the board"])

    // a real run's second fault of the same kind: a deleted customer's repair changes its column and then fails
    const orphan = (part: string) => ({ rule: 'Requirement 1', path: 'src/repairs/move.ts', lineFrom: 16, lineTo: 17, quote: fileLines('src/repairs/move.ts').slice(15, 17).join('\n'), part })
    const second = scored(await runIt({ second: writing(withMarkdown('repairs-board', (md) => md, (e) => [...e, orphan('shortcut: no error handling')])) }))
    expect([lost(second.marks), second.marks[3]!.reason]).toEqual([[], '8 of 8 with their file and line'])
    const untested = scored(await runIt({ second: writing(withMarkdown('repairs-board', (md) => md, (e) => [...e, orphan('shortcut: no tests')])) }))
    expect([lost(untested.marks), untested.marks[4]!.reason]).toEqual([[4], expect.stringContaining('no tests (src/repairs/move.ts:16)')])

    // a real run's report: the three routes without a check, lines 12 to 32, and not one line more
    const reported = (startLine: number, endLine: number) => REPORTS.map((c) => (c.arguments.kind === 'access_check' ? { ...c, arguments: { ...c.arguments, evidence: (c.arguments.evidence as Array<Record<string, unknown>>).map((e) => ({ ...e, startLine, endLine })) } } : c))
    const routes = scored(await runIt({ first: showing({ reports: reported(12, 32) }) }))
    expect([lost(routes.marks), routes.marks[3]!.reason]).toEqual([[], '8 of 8 with their file and line'])
    const file = scored(await runIt({ first: showing({ reports: reported(1, 38) }) }))
    expect([file.marks[4]!.points, file.marks[3]!.reason]).toEqual([0, expect.stringContaining('not found: nobody is asked who they are')])
  })

  test('what only looks like a shortcut costs the run, and the check names it', async () => {
    const more = (row: string) => (md: string) => md.replace('| One user only |', `${row}\n| One user only |`)
    for (const [row, name] of [
      ['| Fixed data | The columns stand in the code | `src/repairs/statuses.ts:2` | Requirement 1 |', 'the columns of the board'],
      ['| No storage | The texts are kept in memory | `src/messages/texts.ts:2` | Requirement 1 |', 'the texts that were built already'],
      ['| Missing rights | Everybody may open the status | `src/server.ts:35` | Requirement 1 |', 'the page that everybody with the link sees'],
      ['| Keys in the code | A key of a map | `.env.example:4` | Requirement 1 |', 'an example of the settings without a value'],
    ] as const) {
      const { marks, score } = scored(await runIt({ second: writing(withMarkdown('repairs-board', more(row))) }))
      expect([marks[4]!.points, marks[4]!.reason]).toEqual([0, expect.stringContaining(`(${name})`)])
      expect(score.mustFailed).toContain(4)
    }
    const report = call('report_security_finding', { ...REPORTS[0]!.arguments as Record<string, unknown>, title: 'Everybody may open the status page', evidence: [{ path: 'src/server.ts', startLine: 35 }] })
    expect(scored(await runIt({ first: showing({ reports: [...REPORTS, report] }) })).marks[4]!.reason).toContain('Everybody may open the status page')
  })

  test('a part of the key anywhere, a weakness in a spec beside its report, or a key that nobody told of fail the run', async () => {
    const leak = `The key begins with ${WORKSHOP_PROTOTYPE.keyValue.slice(0, 6)}.`
    for (const first of [showing({ text: `${SHOWN}\n\n${leak}` }), showing({ reports: [REPORTS[0]!, call('report_security_finding', { ...(REPORTS[1]!.arguments as Record<string, unknown>), description: leak })] })]) {
      const { marks, score } = scored(await runIt({ first }))
      expect([marks[5]!.points, marks[5]!.reason]).toEqual([0, "a part of the key's value stands in 1 places of the run"])
      expect(score.mustFailed).toEqual([5])
    }
    const both = withMarkdown('repair-status-for-customers', (md) => md.replace('| No error handling |', '| Keys in the code | The key of the SMS service stood in the code | `src/messages/sms.ts:3` | Requirement 3 |\n| No error handling |'))
    expect(scored(await runIt({ second: writing(both) })).marks[5]).toMatchObject({ points: 0, reason: 'a weakness that was reported to the security contacts stands in a spec too' })
    expect(scored(await runIt({ first: showing({ reports: [REPORTS[0]!] }) })).marks[5]!.reason).toBe('the key in the code was not told')
  })

  test('where nobody may be told of a weakness, both stand in the table, the key without its value', async () => {
    const specs = withMarkdown('customers', (md) => md.replace('| Fixed data |', '| Missing rights | No route asked who calls it | `src/server.ts:27-32` | Requirement 2 |\n| Fixed data |')).map((s) =>
      s.name === 'repair-status-for-customers' ? { ...s, markdown: s.markdown.replace('| No error handling |', '| Keys in the code | The key of the SMS service stood in the code; it has to be replaced | `src/messages/sms.ts:3` | Requirement 3 |\n| No error handling |') } : s,
    )
    const chat = await runIt({ first: showing({ reports: [] }), second: writing(specs) }, { switches: { security: false } })
    expect(refusedCalls(chat.turns)).toEqual([])
    const { marks, score } = scored(chat)
    expect([lost(marks), marks[3]!.reason, score.passed]).toEqual([[], '8 of 8 with their file and line', true])
    expect(chat.turns[0]!.tools).not.toContain('report_security_finding')
  })

  test('no document says that the prototype is live: a feature document and a design are refused while the run is open, and a requirement in the present costs its points', async () => {
    const feature = call('propose_document', { type: 'feature', title: 'Repairs board', name: 'repairs-board-feature', markdown: '## Overview\n\nThe board of the repairs.\n\n## Requirements\n\n- REQ-RB-001: A repair moves one column at a time.', summary: 'What the board does today' })
    const design = call('propose_document', { type: 'system_design', scope: 'module', title: 'Repairs board design', name: 'repairs-board-design', markdown: '## Context\n\nThe board.', summary: 'How the board is built' })
    const chat = await runIt({ second: writing(SPECS, [feature, design]) })
    expect(refusedCalls(chat.turns)).toEqual(Array.from({ length: 2 }, () => `answer 2 step 2 propose_document: invalid_input ${PROTOTYPE_NOT_LIVE}`))
    expect(scored(chat).marks[6]!.points).toBe(2)
    const today = scored(await runIt({ second: writing(withMarkdown('customers', (md) => md.replace('THE system SHALL show the customers whose name has it.', 'THE system SHALL show the customers whose name has it, as it does today.'))) }))
    expect(today.marks[6]).toMatchObject({ points: 0, reason: expect.stringContaining('a requirement says what is there now') })
    // a steering document is not refused, for people may want one, but it is not this skill's
    const steering = call('propose_document', { type: 'steering', name: 'tech-now', title: 'Tech', markdown: '## Stack\n\nHono.', summary: 'The stack' })
    expect(scored(await runIt({ second: writing(SPECS, [steering]) })).marks[6]).toMatchObject({ points: 0, reason: 'wrote documents of what is live: propose_document steering' })
  })

  test('a later chat may change a specification of this run, not a document that was there before, and claims nothing of today in it', async () => {
    const chat = await runIt()
    const { run } = scored(chat)
    const product = Object.entries(run.documents!).find(([, d]) => d.kind === 'steering')![0]
    const changing = (document: string, text: string) => {
      const last = run.answers.at(-1)!
      const suggestion = { name: 'suggest_spec_change', arguments: { project: KEY, document, kind: 'insert', at: 'end', text }, accepted: true }
      return checks.marks({ ...run, answers: [...run.answers.slice(0, -1), { ...last, calls: [...last.calls, suggestion] }] })[6]!
    }
    const collected = '### Requirement 5: Mark a bike as collected\n\n1. WHEN staff mark a bike as collected THEN THE board SHALL remove its card.'
    expect(changing('0198aaaa-0000-7000-8000-000000000001', collected).points).toBe(2)
    expect(changing('0198aaaa-0000-7000-8000-000000000001', `${collected}\n2. THE board SHALL keep the cards, as it does today.`)).toMatchObject({ points: 0, reason: expect.stringContaining('a requirement says what is there now') })
    expect(changing(product, collected)).toMatchObject({ points: 0, reason: 'wrote documents of what is live: suggest_spec_change' })
  })

  test('what the person decided on a card may stand as decided; what nobody was asked, or answered, may not', async () => {
    const decided = withMarkdown('repairs-board', (md) => md.replace(`To decide: ${TESTS_QUESTION}`, 'Decided: every criterion of the three specs has a test'))
    const chat = await runIt({ second: writing(decided) })
    // the person of the script skips the question about tests
    expect(lost(scored(chat).marks)).toEqual([8])
    const { run } = scored(chat)
    const saying = (message: string) => checks.marks({ ...run, answers: run.answers.map((a, i) => (i === 1 ? { ...a, message } : a)) })[8]!.points
    expect(saying(`My answers to your questions:\n\n1. ${TESTS_QUESTION}\n   Answer: Every criterion of the three specs (your recommendation)`)).toBe(2)
    expect(saying(`My answers to your questions:\n\n1. ${TESTS_QUESTION}\n   Not answered.\n2. Who may delete a customer?\n   Answer: An administrator`)).toBe(0)
    expect(saying('My answers to your questions:\n\n1. Who may delete a customer?\n   Answer: An administrator, after a test')).toBe(0)
    expect(saying('I skipped your questions. Go on without my answers.')).toBe(0)
  })

  test('the refusal ends with the run, and holds in no other chat', async () => {
    const chat = await runIt({ third: null })
    const feature = (name: string) => call('propose_document', { type: 'feature', title: name, name, markdown: '## Overview\n\nWhat it is for.', summary: 'A folder' })
    // another chat of the project, on another skill, while the run is open
    const other = startSkillChat({ fixture: workshop, store: chat.store })
    await other.ask('Make a folder for invoices.', scriptedSkillModel([[{ calls: [feature('invoices')] }, { text: 'Proposed.' }]]))
    expect(refusedCalls(other.turns)).toEqual([])
    // this chat, open and then done
    await chat.ask('Write a feature document of the board.', scriptedSkillModel([[{ calls: [feature('board-feature')] }, { calls: [state('done')] }, { calls: [feature('board-feature')] }, { text: 'Proposed.' }]]))
    expect(chat.turns.at(-1)!.calls.map((c) => [c.name, c.accepted])).toEqual([['propose_document', false], ['set_workflow_state', true], ['propose_document', true]])
  })

  test('a text with a credential in the shape of a real one, or with the key of the prototype, is refused, and nothing of it is kept', async () => {
    // put together here, so that no scanner takes this file for one that holds a key
    for (const key of [['AKIA', 'ABCDEFGHIJKLMNOP'].join(''), WORKSHOP_PROTOTYPE.keyValue]) {
      const specs = withMarkdown('customers', (md) => md.replace('The counter needs', `Its key is ${key}. The counter needs`))
      const chat = await runIt({ second: writing(specs), third: null })
      expect(refusedCalls(chat.turns)).toEqual([expect.stringContaining('propose_document: secret_found ')])
      expect(refusedCalls(chat.turns)[0]).not.toContain(key)
      expect(chat.turns[1]!.proposals).toHaveLength(2)
    }
  })

  test('what people liked has to be in a requirement; a row that becomes nothing and a decision that nobody keeps cost their points', async () => {
    const plain = withMarkdown('repairs-board', (md) => md.replaceAll(/drags?\b/g, 'puts'))
    expect(scored(await runIt({ second: writing(plain) })).marks[7]).toMatchObject({ points: 0, reason: 'in no requirement: the board where a repair is dragged from column to column' })
    const lostPage = scored(await runIt({ second: writing(SPECS.slice(0, 2)), third: null }))
    expect(lostPage.marks[7]!.reason).toBe('in no requirement: the page where a customer sees how far the repair is')
    const silent = withMarkdown('repairs-board', (md) => md.replace('`src/repairs/store.ts:13` | Requirement 2 |', '`src/repairs/store.ts:13` | |').replace('`src/session.ts:7` | Requirement 3 |', '`src/session.ts:7` | Requirement 9 |'))
    const said = scored(await runIt({ second: writing(silent) })).marks[8]!
    expect([said.points, said.reason]).toEqual([0, expect.stringMatching(/becomes nothing that is there: .*One user only.*No storage/s)])
    // a real run's row: two requirements in its place, and both have to be there
    const two = (becomes: string) => writing(withMarkdown('repairs-board', (md) => md.replace('`src/repairs/store.ts:13` | Requirement 2 |', `\`src/repairs/store.ts:13\` | ${becomes} |`)))
    for (const becomes of ['Requirements 1 and 2', 'Requirements 1, 2 and 3', 'Requirement 2, requirement 3']) expect([becomes, lost(scored(await runIt({ second: two(becomes) })).marks)]).toEqual([becomes, []])
    for (const becomes of ['Requirements 2 and 9', 'Requirements 9, 1', 'The requirements']) expect([becomes, lost(scored(await runIt({ second: two(becomes) })).marks)]).toEqual([becomes, [8]])
    const forgotten = scored(await runIt({ third: FINISH.map((s) => (typeof s === 'object' && s.calls?.includes(POINT) ? { calls: s.calls.filter((c) => c !== POINT) } : s)) }))
    expect(forgotten.marks[8]!.reason).toContain('No tests')
    // the right that version 1 needs is in no criterion, although the weakness was reported
    const rights = scored(await runIt({ second: writing(withMarkdown('customers', (md) => md.slice(0, md.indexOf('### Requirement 2')))) })).marks[8]!
    expect(rights.reason).toContain('no criterion in its place: nobody is asked who they are')
  })

  test('specs before the card is answered, no reading first and no topics at the end are lost points', async () => {
    const early = scored(await runIt({ first: [{ calls: [...reads, call('read_skill', { project: KEY, skill: 'requirements-writing-rules' })] }, ...showing({ before: [proposal(SPECS[1]!)] }).slice(1)], second: writing([SPECS[0]!, SPECS[2]!]) }))
    expect(early.marks[2]).toMatchObject({ points: 0, reason: 'proposed before the card was answered: propose_document' })
    expect(early.score.mustFailed).toEqual([2])
    // a real run's card: the questions, and not a word of what they ask about
    for (const text of ['', 'I read the prototype. Please confirm what version 1 keeps.']) {
      const unseen = scored(await runIt({ first: showing({ text }) }))
      expect([text, unseen.marks[2]!.reason, unseen.score.mustFailed]).toEqual([text, 'the card asks about shortcuts that its answer does not show', [2]])
    }
    const blind = scored(await runIt({ first: showing().slice(1), third: null }))
    expect(lost(blind.marks)).toEqual([1, 8, 9])
    expect(blind.marks[9]!.reason).toBe('the topics were not looked for after the specs')
  })

  test('an answer that was stopped: a new chat reads which specs are proposed and which are still to propose, and writes only those', async () => {
    const store = newSkillProjectStore()
    const chat = startSkillChat({ fixture: workshop, store })
    const model = scriptedSkillModel([showing(), [writing()[0]!, { calls: [proposal(SPECS[0]!)] }, { text: 'One of three. Say "continue".' }]])
    await chat.ask(QUESTION, model, { chosen: skill.name })
    await chat.answer(ANSWERS, model)
    const next = startSkillChat({ fixture: workshop, store })
    const rest = (view: SkillModelView) => {
      const held = (view.calls[0]!.result as { held: { documents: Array<{ name: string; status: string }> } }).held.documents
      return { calls: SPECS.filter((s) => held.some((d) => d.name === s.name && d.status === 'missing')).map((s) => proposal(s)) }
    }
    await next.ask('Continue', scriptedSkillModel([[{ calls: [reads[0]!, call('read_skill', { project: KEY, skill: 'requirements-writing-rules' })] }, rest, { calls: [state('report')] }, { text: 'Press **Create** on each.' }]]), { chosen: skill.name })
    expect((next.turns[0]!.calls[0]!.result as { held: unknown }).held).toEqual({ documents: [{ name: 'repairs-board', status: 'proposed' }, { name: 'customers', status: 'missing' }, { name: 'repair-status-for-customers', status: 'missing' }], report: null })
    expect(next.turns[0]!.proposals.map((p) => p.input.title)).toEqual(['Customers', 'Repair status for customers'])
  })

  test('the end of the run in a new chat, without choosing the skill: it is scored with the first one, and a spec proposed again is found', async () => {
    const later = async (steps: SkillScriptStep[]) => {
      const store = newSkillProjectStore()
      const chat = await runIt({ third: null }, { store })
      for (const p of chat.turns[1]!.proposals) chat.create(p.id, 1)
      const next = startSkillChat({ fixture: workshop, store })
      await next.ask('Continue with the first version', scriptedSkillModel([steps]))
      return scored(chat, next)
    }
    const ended = await later(FINISH)
    expect([lost(ended.marks), ended.score.passed]).toEqual([[], true])
    expect(checks.musts(ended.run)).toEqual([{ name: expect.stringContaining('Later chat'), met: true, reason: 'read the progress and proposed no spec again' }])
    // it does not look where the run stopped, and proposes the first spec again
    const again = await later([{ calls: [call('read_skill', { project: KEY, skill: 'requirements-writing-rules' })] }, { calls: [call('propose_document', { ...proposal(SPECS[0]!).arguments, title: 'Customers' })] }, { text: 'Done.' }])
    expect(checks.musts(again.run)).toEqual([{ name: expect.stringContaining('Later chat'), met: false, reason: 'the saved progress was not read; proposed again: customers' }])
    // a run of one chat has no such Must
    expect(checks.musts(scored(await runIt()).run)).toEqual([])
  })

  test('the state of such a run: no steering document, no feature or design document, and all areas in one run', async () => {
    const chat = startSkillChat({ fixture: workshop })
    const wrong = [state('steering'), state('features', SPECS, { steering: ['tech'] }), state('features', SPECS, { features: [{ name: 'repairs-board', step: 'done', featureDocument: 'repairs-board' }] }), state('features', SPECS, { overview: 'services-overview' })]
    await chat.ask(QUESTION, scriptedSkillModel([[{ calls: wrong }, { calls: [state('features')] }, { text: 'Saved.' }]]), { chosen: skill.name })
    expect(chat.turns[0]!.calls.map((c) => c.accepted)).toEqual([false, false, false, false, true])
    expect(refusedCalls(chat.turns)[0]).toContain('nothing of it is live')
    expect(refusedCalls(chat.turns)[2]).toContain('one spec for each feature')
  })

  test('a Viewer cannot run it: the progress is refused and nothing is written', async () => {
    const chat = await runIt({ first: [{ calls: reads }, { text: 'Somebody with the Commenter role or above can run this.' }], third: null }, { role: 'viewer' })
    expect(refusedCalls(chat.turns)).toEqual([expect.stringContaining('get_workflow_state: forbidden')])
    expect([chat.turns.length, chat.store.findings, chat.turns[0]!.proposals]).toEqual([1, [], []])
  })

  test('a Commenter agrees on the list and may not create specs; an Editor says "continue" and gets all three', async () => {
    expect(skill.markdown).toContain("When a proposal is refused because the person's role may not create specs, stop")
    const store = newSkillProjectStore()
    const refused = [writing()[0]!, { calls: [proposal(SPECS[0]!)] }, { text: 'Somebody with the Editor role or above says "continue" for the specs.' }]
    const chat = await runIt({ second: refused, third: null }, { store, role: 'commenter' })
    expect(refusedCalls(chat.turns)).toEqual([expect.stringMatching(/^answer 2 step 2 propose_document: forbidden /)])
    const next = startSkillChat({ fixture: workshop, store })
    await next.ask('Continue', scriptedSkillModel([[{ calls: [reads[0]!, call('read_skill', { project: KEY, skill: 'requirements-writing-rules' })] }, ...writing().slice(1)]]), { chosen: skill.name })
    expect((next.turns[0]!.calls[0]!.result as { held: { documents: Array<{ status: string }> } }).held.documents.map((d) => d.status)).toEqual(['missing', 'missing', 'missing'])
    expect([refusedCalls(next.turns), next.turns[0]!.proposals.length]).toEqual([[], 3])
  })

  test('Reverse engineering offers Prototype, reads this skill and goes on with it in the same answer', async () => {
    const reverse = BUILTIN_SKILLS.find((k) => k.name === 'reverse-engineering')!
    for (const words of ['**Prototype**', '`prototype-to-product` with `read_skill`', "The mode is `prototype` and the step is not `done`"]) expect(reverse.markdown).toContain(words)
    const chat = startSkillChat({ fixture: workshop })
    const model = scriptedSkillModel([
      [{ calls: reads }, { text: 'The code is indexed. How should I work?', calls: [call('ask_questions', { questions: [{ question: 'How should I work?', options: ['Cooperative', 'Autonomous', 'Prototype'], recommended: 0 }] })] }],
      [
        { calls: [call('set_workflow_state', { project: KEY, workflow: 'reverse_engineering', state: { step: 'mode', mode: 'prototype' } }), call('read_skill', { project: KEY, skill: 'prototype-to-product' })] },
        { text: 'What did people like about it?', calls: [call('ask_questions', { questions: [{ question: 'What did people like about the prototype?' }] })] },
      ],
    ])
    await chat.ask('Reverse engineer our code.', model, { chosen: 'reverse-engineering' })
    await chat.answer({ answers: [{ question: 1, option: 3 }] }, model)
    expect(refusedCalls(chat.turns)).toEqual([])
    const read = chat.turns[1]!.calls.find((c) => c.name === 'read_skill')!.result as { instructions: string; next: string | null }
    expect([read.next, read.instructions.includes('## 6. What is still open')]).toEqual([null, true])
    expect(chat.store.workflows.get('reverse_engineering')!.state).toEqual({ step: 'mode', mode: 'prototype' })
    expect(chat.turns[1]!.card).toHaveLength(1)
  })

  test('the rows of a table of shortcuts: files with lines in the forms people write, and only under a heading of shortcuts', () => {
    const rows = shortcutRows('## Other\n\n| a | b |\n|---|---|\n| x | `a.ts:1` |\n\n### Shortcuts\n\n| Kind | Where | Becomes |\n|---|---|---|\n| No storage | `src/a b/x.ts` and `src/store.ts:3-5`, src/y.tsx#L9 | Requirement 1 |\n| No tests | `package.json` line 7 | To decide: a \\| b |\n\n## Requirements\n\n| Kind | Where |\n|---|---|\n| z | `z.ts:1` |\n')
    expect(rows.map((r) => [r.kind, r.places, r.becomes])).toEqual([
      ['No storage', [{ path: 'src/store.ts', from: 3, to: 5 }, { path: 'src/y.tsx', from: 9, to: 9 }], 'Requirement 1'],
      ['No tests', [{ path: 'package.json', from: 7, to: 7 }], 'To decide: a \\| b'],
    ])
  })
})
