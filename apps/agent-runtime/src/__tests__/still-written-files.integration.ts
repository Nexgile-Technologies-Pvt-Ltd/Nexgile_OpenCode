/**
 * A bank writes a file into a folder while a workflow looks there (END-5, #2215), in the real program: the run waits until it is whole, says why, and
 * then has all of it. The folder is the one of the example "contract-changes", with the contracts on the server for files.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { sha256 } from '@nexgile/agent-runtime/store'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { DEV_SFTP } from '../../../../infra/dev/fake-sftp.ts'
import { ChangesDesk } from './changes-desk.ts'

setDefaultTimeout(90_000)

const READ = 'ontology/reads/contract-of-ticket.yaml'
let desk: ChangesDesk
beforeAll(async () => {
  desk = await ChangesDesk.open({ tickets: 4 })
  expect(await desk.activate({ [READ]: ['connection: tickets\ncall: { fetch: "${input.name}", from: { table: incident, record: "${input.ticket}" } }', 'connection: archive\ncall: { fetch: "in/${input.name}" }'] })).toBeNull()
})
afterAll(() => desk?.close())

const begin = async (ticket: string, name: string): Promise<string> => (await desk.ask(desk.mia, 'POST', '/workflows/archive-contract/runs', { input: { ticket, supplier: 'Nordwind', name }, inMyName: true })).runId
const until = async (runId: string, is: (run: any) => boolean): Promise<any> => {
  for (const last = Date.now() + 60_000; ; await Bun.sleep(50)) {
    const run = await desk.ask(desk.olga, 'GET', `/runs/${runId}`)
    if (is(run)) return run
    if (Date.now() > last) throw new Error(`The run ${runId} did not get there: ${JSON.stringify(run).slice(0, 600)}`)
  }
}

test('the run waits while the file grows, its record says why, and the archive gets every byte of it', async () => {
  const bytes = pdfFile([{ lines: Array.from({ length: 40 }, (_, at) => `Payment ${at}: 10.00 EUR`) }])
  const writer = desk.sftp.writes(`${DEV_SFTP.home}/archive/in/payments.pdf`, bytes)
  writer.more(Math.floor(bytes.length / 2))
  // somebody writes as long as the run has not said that it waits
  const growing = setInterval(() => void (writer.left > 200 && writer.more(1)), 200)
  const runId = await begin('INC0010001', 'payments.pdf')
  const waiting = await until(runId, ({ waitsFor }) => waitsFor.length > 0)
  clearInterval(growing)
  expect(waiting.waitsFor).toMatchObject([{ about: 'time', key: 'still_at_work' }])
  expect((await desk.events(runId)).filter(({ type, problem }) => type === 'action.failed' && problem)).toMatchObject([{ problem: { code: 'still_at_work', message: expect.stringMatching(/^"payments\.pdf" is still being written\./) } }])
  writer.more()
  const run = await until(runId, ({ endedAt }) => endedAt !== null)
  expect([run.state, await desk.whyFailed(runId).then((why) => why.split('\n').filter((line) => !line.startsWith('still_at_work')))]).toEqual(['done', []])
  expect(sha256(desk.inArchive('Nordwind.pdf')!)).toBe(sha256(bytes))
})
