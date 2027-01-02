/**
 * Google Docs and Google Tasks (ACT-9, #2143) with the real program as processes of its own, which are killed and stopped again and again, also in the
 * moment in which Google has changed a document and the answer is still on its way. Google knows no key of ours. The name that a change leaves behind in
 * the document, and what an action finds there, has to be enough: each price, clause, row, proposal, comment, answer and task is there once, and of two
 * paragraphs with the same words one goes and one stays. `KILLS=52` kills them more often than every run of the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { googleOf } from '../../../../infra/dev/__tests__/fake-apps/google-help.ts'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { allDone, names, runsOf, untilSame } from './falling-programs.ts'
import { freePort } from './free-port.ts'
import { ADAM, EDDIE, entry, FREE, GOOGLE, MIA, officeFiles, officeKey } from './google-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(600_000)
const AFTER_FALLS_MS = 300_000
const KILLS = Number(process.env.KILLS ?? 20)
const [PRICES, CLAUSES, ROWS, TWINS, TALKS, TASKS] = [names('P-', 10), names('C-', 9), names('R-', 9), names('S-', 7), names('T-', 7), names('D-', 11)]
const AWAY = ['a', 'b', 'c'].map((at) => `away ${at}`)
const [OFFER, CONTRACT, PAPER] = ['1Offer_of_the_test_0123456789abcdefgh', '1Contract_of_the_test_0123456789abcd', '1Paper_of_the_test_0123456789abcdefgh']

/** What the settings of the connection name. Without that, nothing of it is allowed. */
const ACTIONS = [
  'read-document', 'find-in-document', 'replace-text', 'insert-text', 'add-table-row', 'delete-block', 'put-text-back', 'write-comment', 'answer-comment', 'take-comment-back', 'take-answer-back', 'propose-change',
  'take-proposal-back', 'find-tasks', 'make-task', 'change-task', 'put-task-back', 'finish-task', 'open-task-again', 'delete-task',
]
const TEXT = { type: 'string', maxLength: 1000 }
const FINAL = { effect: 'final', undo: null }
const once = (...key: string[]) => ({ key: ['${run.caseId}', ...key], ...FREE })
const IN = { document: '${input.document}' }
const PLACE = { object: 'document', depends_on: ['document'] }
/** How the program sees afterwards that it has happened, when a call was cut for the third time and nobody knows what came of it. This Google shows a change at once. */
const sees = (read: string, expect: string, given: object = IN) => ({ check: { read, with: given, expect, late: '10s' } })
const holds = (read: string, words: string) => sees(read, `contains(\${output.text}, ${words})`)
const known = (expect: string) => sees('to-do', expect, {})
const step = (id: string, action: string, given: object) => ({ id, title: `Do ${id}`, kind: 'action', action, with: given, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' })
/** Reads where these words stand, for the steps behind it. */
const find = (id: string, read: string, document: string, words: string) => ({ id, title: `Look for ${id}`, kind: 'read', read, with: { document, find: words } })
/** What happens at the first of these places. */
const atFirst = (id: string, ...steps: object[]) => ({ id: `at-${id}`, title: `At ${id}`, kind: 'each', items: `\${steps.${id}.output.places}`, at_once: 1, max: 9, steps: steps.map((one) => ({ ...one, when: '${index} == 0' })) })
const workflow = (id: string, steps: object[]): [string, string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: { order: TEXT }, required: ['order'] }, steps, deadline: '1d',
})]
const files: Record<string, string> = officeFiles(
  ['ontology/objects/document.yaml', JSON.stringify({ id: 'document', title: 'Document', description: 'A document of the office.', key: ['document'], fields: { document: { type: 'string' }, state: { type: 'string' }, text: { type: 'string' } }, source: { kind: 'service', ref: GOOGLE }, valid: { from: '2026-01-01', until: null }, state: 'approved', owner: 'role:shop-lead' })],
  // three people, because Google lets one of them change documents 60 times a minute
  ...([['eddie', EDDIE], ['mia', MIA], ['adam', ADAM]] as const).flatMap(([name, who]) => [
    entry(`paper-${name}`, { action: 'read-document', title: 'What a document says', takes: ['document', 'comments'], who, decides: { object: 'document' } }),
    entry(`where-${name}`, { action: 'find-in-document', title: 'Where it says so', takes: ['document', 'find'], who, decides: { object: 'document' } }),
    entry(`back-${name}`, { action: 'put-text-back', title: 'As it was', takes: ['document', 'before'], who, decides: { ...FINAL, ...once('${input.before.steps}'), check: { read: `paper-${name}`, with: IN, expect: 'true' } } }),
  ]),
  entry('reword', { action: 'replace-text', title: 'Write other words', takes: ['document', 'find', 'text'], who: EDDIE, undo: 'back-eddie', decides: { ...PLACE, ...once('${input.text}'), ...holds('paper-eddie', '${input.text}') } }),
  entry('propose', { action: 'propose-change', title: 'Propose other words', takes: ['document', 'find', 'text'], who: EDDIE, undo: 'unpropose', decides: { ...PLACE, ...once('${input.text}'), ...sees('paper-eddie', 'contains(join(pick(${output.proposals}, "about"), " "), ${input.text})') } }),
  entry('unpropose', { action: 'take-proposal-back', title: 'Take the proposal away', takes: ['document', 'proposals'], who: EDDIE, decides: { ...FINAL, ...once('${input.document}'), check: { read: 'paper-eddie', with: IN, expect: 'true' } } }),
  entry('add', { action: 'insert-text', title: 'Write on', takes: ['document', 'text'], who: MIA, undo: 'back-mia', decides: { object: 'document', ...once('${input.text}'), ...holds('paper-mia', '${input.text}') } }),
  entry('row', { action: 'add-table-row', title: 'Write into the table', takes: ['document', 'block', 'rows'], who: MIA, undo: 'back-mia', decides: { ...PLACE, ...once('${input.block}', '${input.rows}'), ...holds('paper-mia', 'join(pick(flatten(${input.rows}, "cells"), "text"), " ")') } }),
  entry('cut', { action: 'delete-block', title: 'Take a paragraph out', takes: ['document', 'block'], who: ADAM, undo: 'back-adam', decides: { ...PLACE, ...once('${input.block}'), ...sees('paper-adam', 'not contains(${output.text}, ${input.block})') } }),
  entry('say', { action: 'write-comment', title: 'Write a comment', takes: ['document', 'block', 'text'], who: ADAM, undo: 'unsay', decides: { ...PLACE, ...once('${input.block}', '${input.text}'), ...sees('paper-adam', 'contains(pick(${output.comments}, "text"), ${input.text})') } }),
  entry('unsay', { action: 'take-comment-back', title: 'Take the comment away', takes: ['document', 'comment'], who: ADAM, decides: { ...FINAL, ...once('${input.comment}'), check: { read: 'paper-adam', with: IN, expect: 'true' } } }),
  entry('answer', { action: 'answer-comment', title: 'Answer a comment', takes: ['document', 'comment', 'text'], who: ADAM, undo: 'unanswer', decides: { ...once('${input.comment}'), ...sees('paper-adam', 'contains(pick(flatten(${output.comments}, "answers"), "text"), ${input.text})') } }),
  entry('unanswer', { action: 'take-answer-back', title: 'Take the answer away', takes: ['document', 'comment', 'answer'], who: ADAM, decides: { ...FINAL, ...once('${input.answer}'), check: { read: 'paper-adam', with: IN, expect: 'true' } } }),
  entry('to-do', { action: 'find-tasks', title: 'What is to do', takes: ['words'], limit: 100 }),
  entry('note', { action: 'make-task', title: 'Write down what is to do', takes: ['title', 'due'], undo: 'strike', decides: { ...once('${input.title}'), ...known('contains(pick(${output}, "title"), ${input.title})') } }),
  entry('strike', { action: 'delete-task', title: 'Nobody has to do it', takes: ['task'], decides: { ...FINAL, ...once('${input.task}'), ...known('not contains(pick(${output}, "task"), ${input.task})') } }),
  entry('later', { action: 'change-task', title: 'It has more time', takes: ['task', 'due'], undo: 'as-before', decides: { ...once('${input.task}'), ...known('contains(pick(where(${output}, "due", "==", ${input.due}), "task"), ${input.task})') } }),
  entry('as-before', { action: 'put-task-back', title: 'The day of before', takes: ['task', 'before'], decides: { ...FINAL, ...once('${input.task}'), ...known('true') } }),
  entry('tick', { action: 'finish-task', title: 'It is done', takes: ['task'], undo: 'untick', decides: { ...once('${input.task}'), ...known('contains(pick(where(${output}, "isDone"), "task"), ${input.task})') } }),
  entry('untick', { action: 'open-task-again', title: 'It is not done', takes: ['task'], decides: { ...FINAL, ...once('${input.task}'), ...known('true') } }),
  workflow('price', [
    step('price', 'reword', { document: OFFER, find: 'Price of ${input.order}: open', text: 'Price of ${input.order}: 9,900 EUR' }),
    step('proposal', 'propose', { document: OFFER, find: 'Note of ${input.order}', text: '${input.order}: a remark' }),
  ]),
  workflow('clause', [step('clause', 'add', { document: CONTRACT, text: 'Clause ${input.order} holds.' })]),
  workflow('row', [find('table', 'where-mia', CONTRACT, 'Head of the table'), atFirst('table', step('row', 'row', { document: CONTRACT, block: '${item.block}', rows: [{ cells: [{ column: '1', text: 'Row ${input.order}' }] }] }))]),
  workflow('twin', [find('twins', 'where-adam', PAPER, 'Twin of ${input.order}'), atFirst('twins', step('gone', 'cut', { document: PAPER, block: '${item.block}' }))]),
  workflow('talk', [
    find('about', 'where-adam', PAPER, 'About ${input.order}'),
    atFirst('about',
      step('said', 'say', { document: PAPER, block: '${item.block}', text: 'Question ${input.order}' }),
      step('answered', 'answer', { document: PAPER, comment: '${steps.said.output.comment}', text: 'Answer ${input.order}' })),
  ]),
  workflow('task', [
    step('made', 'note', { title: 'Task ${input.order}', due: '2030-03-04' }),
    step('moved', 'later', { task: '${steps.made.output.task}', due: '2030-03-11' }),
    step('done', 'tick', { task: '${steps.made.output.task}' }),
  ]),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'It is written', workflow: 'clause', input: { order: 'one' }, must: true, expect: { actions: [{ action: 'add', times: 1 }] } })],
)

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
const google = googleOf(() => apps)
const state = () => apps.state('google') as any
const order = (id: string, title: string): Promise<unknown> => programs.post(`/workflows/${id}/runs`, { input: { order: title } })
const TABLE = '| Head of the table |\n| --- |\n| First |'

beforeAll(async () => {
  const port = await freePort()
  // what changes a document or a task; the sign-in and the reads go through at once
  line = slowLine(`http://127.0.0.1:${port}`, (method, path) => method !== 'GET' && !/token$|\/_dev\//i.test(path))
  // a service account says for which address its word is, so Google has to know that it stands behind the line
  apps = await startFakeApps({ port, origin: line.url })
  const [prices, twins, talks] = [[...PRICES, ...AWAY], [...TWINS, ...AWAY], [...TALKS, ...AWAY]]
  const document = (id: string, who: string, name: string, text: string) => apps.do('google', 'file', { id, in: who, name, type: 'document', text })
  await document(OFFER, 'eddie', 'Offer', prices.map((title) => `Price of ${title}: open\n\nNote of ${title}`).join('\n\n'))
  await document(CONTRACT, 'mia', 'Contract', `# Contract\n\n${TABLE}\n\nClauses`)
  await document(PAPER, 'adam', 'Paper', [...twins.flatMap((title) => [`Twin of ${title}`, `Twin of ${title}`]), ...talks.map((title) => `About ${title}`), 'End'].join('\n\n'))
  const key = (await officeKey(apps)).GOOGLE_KEY!
  programs = await ProgramsWithSystems.open(line, { office: { settings: { app: GOOGLE, sign_in: { service_account: { acts_for: [MIA, EDDIE, ADAM] } }, actions: ACTIONS }, key, workflows: ['price', 'clause', 'row', 'twin', 'talk', 'task'] } }, files, ['connections'])
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

const textOf = (id: string): string => state().documents.find((one: any) => one.id === id).text
const times = (text: string, words: string): number => text.split(words).length - 1
/** Everything that was asked for is there once, and all else is as it was. */
async function isThereOnce(all: Record<'prices' | 'clauses' | 'rows' | 'twins' | 'talks' | 'tasks', readonly string[]>): Promise<void> {
  const offer = textOf(OFFER)
  for (const title of [...PRICES, ...AWAY]) {
    const isDone = all.prices.includes(title)
    expect([title, times(offer, `Price of ${title}: open`), times(offer, `Price of ${title}: 9,900 EUR`)]).toEqual([title, isDone ? 0 : 1, isDone ? 1 : 0])
  }
  expect(times(offer, 'Price of ')).toBe(PRICES.length + AWAY.length)
  const contract = textOf(CONTRACT)
  expect([...contract.matchAll(/Clause \S.*? holds\./g)].map(String).sort()).toEqual(all.clauses.map((title) => `Clause ${title} holds.`).sort())
  expect([...contract.matchAll(/Row (?:R-\d+|away \w)/g)].map(String).sort()).toEqual(all.rows.map((title) => `Row ${title}`).sort())
  const paper = textOf(PAPER)
  for (const title of [...TWINS, ...AWAY]) expect([title, times(paper, `Twin of ${title}`)]).toEqual([title, all.twins.includes(title) ? 1 : 2])
  const { body } = await google.call(await google.asService(ADAM, 'drive'), 'GET', `docs.googleapis.com/v1/documents/${PAPER}?includeTabsContent=true&commentsViewMode=COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS`)
  expect(body.comments.map(({ headPost, replies }: any) => [headPost.content, ...(replies ?? []).map(({ content }: any) => content)]).sort()).toEqual(all.talks.map((title) => [`Question ${title}`, `Answer ${title}`]).sort())
  const tasks = state().task_lists.filter(({ person }: any) => person === MIA).flatMap(({ tasks: some }: any) => some)
  expect(tasks.map(({ title, due, done }: any) => [title, String(due).slice(0, 10), Boolean(done)]).sort()).toEqual(all.tasks.map((title) => [`Task ${title}`, '2030-03-11', true]).sort())
}
/** The proposals of the document, each with the words that it wants. */
async function proposals(): Promise<string[]> {
  const { body } = await google.call(await google.asService(EDDIE, 'drive'), 'GET', `docs.googleapis.com/v1/documents/${OFFER}?includeTabsContent=true&suggestionsViewMode=SUGGESTIONS_INLINE`)
  const words: string[] = body.tabs[0].documentTab.body.content.flatMap(({ paragraph }: any) => (paragraph?.elements ?? []).filter(({ textRun }: any) => textRun?.suggestedInsertionIds).map(({ textRun }: any) => textRun.content))
  return words
}

/** Somebody says yes to what is deleted, while they fall too. */
async function yes(times: number): Promise<void> {
  for (let at = 0; at < times; at++) {
    await Bun.sleep(550)
    await programs.approve()
  }
}
const untilDone = (id: string, prefix: string, titles: readonly string[]) => untilSame(`the runs of ${id}`, async () => { await programs.approve(); return runsOf(programs.t, id, prefix) }, allDone([...titles]), AFTER_FALLS_MS)

test(`two programs are killed ${KILLS} times while 53 runs work in three documents and one list of tasks: every change is there once`, async () => {
  const soon = () => programs.amongTheFalls(KILLS)
  const work = [['price', PRICES], ['clause', CLAUSES], ['row', ROWS], ['twin', TWINS], ['talk', TALKS], ['task', TASKS]] as const
  const falls = await programs.fallWhile(KILLS, () => Promise.all([yes(KILLS), ...work.flatMap(([id, titles]) => titles.map(async (title) => { await soon(); await order(id, title) }))]), { patienceMs: 8_000, lifeMs: 3_000 })
  for (const [id, titles] of work) await untilDone(id, titles[0]!.slice(0, 2), titles)

  await isThereOnce({ prices: PRICES, clauses: CLAUSES, rows: ROWS, twins: TWINS, talks: TALKS, tasks: TASKS })
  expect(await proposals()).toEqual(PRICES.map((title) => `${title}: a remark`))
  expect(await programs.unknown()).toEqual([])
  console.log(`${falls} falls, 53 runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('the database is away for 30 seconds while they work: each is there once', async () => {
  const work = ['price', 'clause', 'row', 'twin', 'talk', 'task']
  const program = await programs.withoutDatabase(30_000, () => AWAY.flatMap((title) => work.map((id) => order(id, title))))
  for (const id of work) await untilDone(id, 'away', AWAY)
  await isThereOnce({ prices: [...PRICES, ...AWAY], clauses: [...CLAUSES, ...AWAY], rows: [...ROWS, ...AWAY], twins: [...TWINS, ...AWAY], talks: [...TALKS, ...AWAY], tasks: [...TASKS, ...AWAY] })
  expect(await proposals()).toEqual([...PRICES, ...AWAY].map((title) => `${title}: a remark`))
  expect(program.child.exitCode).toBeNull()
})

test('no secret is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
