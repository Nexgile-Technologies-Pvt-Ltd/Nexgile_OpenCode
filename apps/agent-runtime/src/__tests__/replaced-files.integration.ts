/**
 * A bank puts the next file there under the same name while a workflow still works with the last one (END-5, #2215), in the real program and with the
 * real database: nobody has read the next one, so no action takes it away. The package names the file by the input, as most people write it.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { sha256 } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { DEV_SFTP } from '../../../../infra/dev/fake-sftp.ts'
import { ChangesDesk } from './changes-desk.ts'
import { installedRelease } from './installed-release.ts'
import { paymentFiles } from './payments-package.ts'

setDefaultTimeout(90_000)

const IN = `${DEV_SFTP.home}/archive/in`
const paper = (words: string): Uint8Array => pdfFile([{ lines: [words] }])
let desk: ChangesDesk
beforeAll(async () => {
  desk = await ChangesDesk.open({ tickets: 2 })
  const releaseId = await installedRelease(desk.program, { files: paymentFiles() })
  const [{ digest }] = (await desk.t.owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
  const { store, releases } = desk.program.runtime
  await openConnections(store, 'finance', (await releases.load('finance', digest))!)
  expect(await releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })).toMatchObject({ kind: expect.not.stringMatching('refused') })
})
afterAll(() => desk?.close())

const collect = async (workflow: string, name: string) => {
  const { runId } = await desk.ask(desk.mia, 'POST', `/workflows/${workflow}/runs`, { input: { name }, inMyName: true })
  const { state } = await desk.atRest(runId)
  const events = await desk.events(runId)
  return { runId, state, events, refused: events.filter(({ type }) => type === 'action.refused').map(({ problem }) => problem.message), reads: events.filter(({ type, step }) => type === 'action.asked' && step?.startsWith('payment')).length }
}
/** The bank puts the next one there as soon as the Runtime has fetched the one that is there and comes again. */
const meanwhile = (name: string, next: Uint8Array) => {
  let isFetched = false
  desk.sftp.onStep = (step) => {
    if (step === `OPEN ${IN}/${name}`) isFetched = true
    else if (isFetched && step.startsWith('REALPATH')) {
      desk.sftp.onStep = null
      desk.sftp.put(`${IN}/${name}`, next)
    }
  }
}

test('the next file stays when the last one is taken away, and the run is done', async () => {
  const [first, second] = [paper('The payments of Monday'), paper('The payments of Tuesday, which are more')]
  desk.sftp.put(`${IN}/payments.pdf`, first, new Date(Date.now() - 3_600_000))
  meanwhile('payments.pdf', second)
  const monday = await collect('collect', 'payments.pdf')
  expect([monday.state, monday.refused]).toEqual(['done', ['The file "payments.pdf" of the system "archive" has changed since this run read it. It was not taken away.']])
  expect(sha256(desk.inArchive('kept/payments.pdf')!)).toBe(sha256(first))
  expect(sha256(desk.inArchive('in/payments.pdf')!)).toBe(sha256(second))
  // nothing of the name or the content stands in the table, and the digest is the one of the first file
  const met = (await desk.t.owner`select file, mark, digest from files_met where run_id = ${monday.runId}`) as Array<{ file: string; mark: string; digest: string }>
  expect(met.map(({ digest }) => digest)).toEqual([sha256(first), sha256(first)])
  expect(JSON.stringify(met)).not.toContain('payments')
})

test('a run that has changed nothing yet reads again by itself, and takes away the one that it has read', async () => {
  const [first, second] = [paper('One'), paper('Two, and more of them')]
  desk.sftp.put(`${IN}/list.pdf`, first, new Date(Date.now() - 3_600_000))
  meanwhile('list.pdf', second)
  const { state, refused, reads } = await collect('only-take', 'list.pdf')
  expect([state, refused, reads]).toEqual(['done', ['The file "list.pdf" of the system "archive" has changed since this run read it. It was not taken away.'], 2])
  expect(desk.inArchive('in/list.pdf')).toBeNull()
})

test('what a run has met goes with the personal data of its case', async () => {
  desk.sftp.put(`${IN}/person.pdf`, paper('Anna'), new Date(Date.now() - 3_600_000))
  const { runId, state } = await collect('collect', 'person.pdf')
  expect(state).toBe('done')
  const count = async () => ((await desk.t.owner`select count(*)::int as n from files_met where run_id = ${runId}`) as [{ n: number }])[0].n
  expect(await count()).toBeGreaterThan(0)
  const [{ case_id: caseId }] = (await desk.t.owner`select case_id from runs where id = ${runId}`) as [{ case_id: string }]
  await desk.t.owner`select forget_rest_of_runs('finance', ${desk.t.owner.array([runId], 'TEXT')})`
  expect([caseId.length > 0, await count()]).toEqual([true, 0])
})
