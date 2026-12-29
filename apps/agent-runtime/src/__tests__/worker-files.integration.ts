/**
 * Files in and out of functions of an action worker (FIL-5), in the real program and with the real library: what a person hands in reaches the function byte for
 * byte, and what the function makes is a file of the case. The rules for the content are asked before a file goes out.
 */
import { type CallFiles, type RunningWorker, startWorker } from '@nexgile/adk/worker'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { handIn } from './handed-in.ts'
import { digestOf, letterOf as letter, PAPERS_FILES, papersFunctions, papersWorkflow as workflow } from './papers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'
import { openFilesIn } from './worker-shop.ts'

const AREA = '/api/v1/areas/finance'
let t: TestInstallation
let program: Program
let mia: TestCaller
let olga: TestCaller
let sven: TestCaller
let worker: RunningWorker
const papers = papersFunctions()
const { got, gave, functions } = papers

beforeAll(async () => {
  const rule = '    content: { own: [{ name: Code names, words: [Falkenhorst], then: note, places: { to_system: hide } }] }\n'
  t = await createInstallation((text) => withFeatures('files')(text).replace('    roles:\n', `    connections:\n      papers: { kind: worker }\n${rule}    roles:\n`))
  program = await t.start({ workerTimes: { roundMs: 200 } })
  await openFilesIn('finance', program, PAPERS_FILES, [
    workflow('whole', ['stamp', 'pages', 'file'], '{ stamped: "${steps.stamp.output.stamped}", same: "${steps.stamp.output.same}", cover: "${steps.pages.output.cover}", receipt: "${steps.file.output.receipt}" }'),
    workflow('stamps', ['stamp'], '{ stamped: "${steps.stamp.output.stamped}" }'),
    workflow('counts', ['pages'], '{ cover: "${steps.pages.output.cover}" }'),
    workflow('files', ['file'], '{ receipt: "${steps.file.output.receipt}" }'),
  ])
  ;[mia, olga, sven] = await Promise.all([addPerson(program, 'Mia', { finance: ['operator'] }), addPerson(program, 'Olga', { finance: ['operator'] }), addPerson(program, 'Sven', { sales: ['operator'] })])
  const key = await addKey(program, 'finance', 'worker', { worker: { connection: 'papers', functions: functions.map(({ name }) => name) } })
  worker = startWorker({ address: program.url, key: key.headers.authorization!.slice(7), connection: 'papers', functions, log: () => {}, stopsAtSignals: false })
}, 60_000)
afterAll(async () => {
  await worker?.stop({ withinSeconds: 0 }).catch(() => {})
  await t?.drop()
})

const api = async (caller: TestCaller, method: string, path: string, body?: unknown) => {
  const answer = await call(program, caller, method, `${AREA}/${path}`, body)
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
async function begin(id: string, bytes: Uint8Array, name = 'letter.txt'): Promise<string> {
  const file = await handIn(program, name, bytes, mia)
  return (await api(mia, 'POST', `workflows/${id}/runs`, { input: { ref: crypto.randomUUID(), letter: file.id } })).runId
}
async function atRest(runId: string): Promise<any> {
  let run: any
  await until(`${runId} rests`, async () => {
    run = await api(mia, 'GET', `runs/${runId}`)
    return run.endedAt !== null || run.waitsFor.length > 0
  })
  return run
}
const eventsOf = async (runId: string): Promise<any[]> => (await api(mia, 'GET', `runs/${runId}/events?limit=200`)).events.map(({ event }: any) => event)
const bytesOf = async (id: string, who = mia) => {
  const response = await fetch(`${program.url}${AREA}/files/${id}/content`, { headers: who.headers })
  return response.status === 200 ? new Uint8Array(await response.arrayBuffer()) : response.status
}

test('a step, a read and an action get the file as it was handed in, and what they make are files of the case', async () => {
  got.length = 0
  const sent = letter('Guten Tag, Größe „5“', 5_000_000)
  const runId = await begin('whole', sent, 'Brief „5“ & Co.txt')
  expect(await atRest(runId)).toMatchObject({ state: 'done' })
  expect(got.map(({ by, name, type, size, sha256 }) => ({ by, name, type, size, sha256 }))).toEqual(['stamp', 'countPages', 'filePaper'].map((by) => ({ by, name: 'Brief „5“ & Co.txt', type: 'text/plain', size: sent.length, sha256: digestOf(sent) })))
  const events = await eventsOf(runId)
  const { output } = events.at(-1)
  for (const [field, what] of [['stamped', 'stamp'], ['cover', 'cover'], ['receipt', 'receipt']] as const) expect(digestOf((await bytesOf(output[field])) as Uint8Array)).toBe(digestOf(gave.get(what)!))
  // the one that was only passed on is the same file, and not a copy
  expect(output.same).toBe(events[0].input.letter)
  expect(events.filter(({ type }) => type === 'file.sent').map(({ requestKey, connection, digest }) => ({ requestKey, connection, digest }))).toEqual(['stamp', 'pages', 'file'].map((step) => ({ requestKey: expect.stringContaining(step), connection: 'papers', digest: digestOf(sent) })))
  // the Runtime looks for itself what it is
  expect(events.filter(({ type }) => type === 'file.came').map(({ name, mediaType, field }) => [name, mediaType, field])).toEqual([
    ['Gestempelt – Brief „5“ & Co.txt', 'text/plain', 'stamp.stamped'], ['cover.txt', 'text/plain', 'count-pages.cover'], ['receipt.txt', 'text/plain', 'file-paper.receipt'],
  ])
  expect(JSON.stringify(events)).not.toContain('came:')
  // another person of the area may see it, another area may not
  expect([typeof (await bytesOf(output.receipt, olga)), await bytesOf(output.receipt, sven)]).toEqual(['object', 404])
})

test('a step whose file has something in it that a rule hides does not get it, and the run says why', async () => {
  got.length = 0
  const runId = await begin('stamps', letter('About Falkenhorst'))
  expect(await atRest(runId)).toMatchObject({ state: 'failed' })
  const events = await eventsOf(runId)
  expect(got).toEqual([])
  expect(events.some(({ type }) => type === 'file.sent')).toBe(false)
  expect(events.find(({ type }) => type === 'content.checked')).toMatchObject({ place: 'to_system' })
  expect(events.flatMap(({ problem }) => (problem ? [problem] : []))[0]).toMatchObject({ code: 'file_held', message: expect.stringContaining('In a file nothing can be hidden') })
})

test('for an action a person decides about such a file before the function begins, and a read is refused', async () => {
  got.length = 0
  const bytes = letter('About Falkenhorst')
  const [filing, counting] = await Promise.all([begin('files', bytes), begin('counts', bytes)])
  const waits = await atRest(filing)
  expect([waits.waitsFor.length, got]).toEqual([1, []])
  expect(await atRest(counting)).toMatchObject({ state: 'failed' })
  expect(got).toEqual([])
  await api(olga, 'POST', `approvals/${waits.waitsFor[0].id}/decide`, { answer: 'yes' })
  await until('it is filed', async () => (await api(mia, 'GET', `runs/${filing}`)).state === 'done')
  expect(got.map(({ by, sha256 }) => [by, sha256])).toEqual([['filePaper', digestOf(bytes)]])
  expect((await eventsOf(filing)).filter(({ type }) => type === 'file.sent')).toMatchObject([{ digest: digestOf(bytes), connection: 'papers' }])
})

test('a file that nobody takes ends the step with the reason, and no text of a worker stands in the place of a file', async () => {
  const program = Buffer.concat([Buffer.from('MZ\x90\0\x03\0\0\0\x04\0\0\0\xff\xff', 'latin1'), new Uint8Array(200)])
  for (const [gives, why] of [
    [(files: CallFiles) => files.give({ name: 'setup.txt', bytes: program }), 'holds a program'],
    [async () => `came:file-${crypto.randomUUID()}`, 'gone'],
    [async () => 'came:https://example.com', 'gone'],
  ] as const) {
    papers.instead = gives
    const runId = await begin('stamps', letter('Dear all'))
    expect(await atRest(runId)).toMatchObject({ state: 'failed' })
    expect((await eventsOf(runId)).flatMap(({ problem }) => (problem ? [problem] : []))[0]).toMatchObject({ code: 'file_not_kept', message: expect.stringContaining(why) })
  }
  papers.instead = null
})
