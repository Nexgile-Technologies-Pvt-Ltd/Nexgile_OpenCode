/**
 * Files of old Office programs in the running program (FIL-3): the service for them is another program that can be away, and nothing is lost or
 * said wrongly meanwhile. A reader that is made up stands in the service, so that this runs without LibreOffice; what LibreOffice makes of the
 * files is tested beside the readers.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { officeProcess, serveOffice } from '@nexgile/agent-runtime/documents'
import { OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/bulk-order')
const AREA = '/api/v1/areas/finance'
const ROWS = { ok: true, rows: [{ part: 'P-20', pieces: 3, needed: null, remark: null }] }
const PRICES = { ok: true, rows: [{ number: 'P-20', price: '12.5' }] }

/** What the service was asked for. */
const orders: string[][] = []
const service = (port = 0) =>
  serveOffice({
    key: KEY, atOnce: 2, version: '1.0.0', listen: { host: '127.0.0.1', port }, onError: () => {},
    reader: {
      run: async (_bytes, options) => {
        orders.push([...options!.args!])
        const { table } = JSON.parse(options!.args![2]!) as { table: { sheet?: unknown } }
        return { ok: true, said: JSON.stringify(table.sheet === 2 ? PRICES : ROWS) }
      },
    },
  })

let t: TestInstallation
let program: Program
let shop: TestCaller
let olga: TestCaller
let open: ReturnType<typeof service> | null = null
let port = 0
beforeAll(async () => {
  // a port that is free: the service itself comes later
  const first = service()
  port = Number(new URL(first.url).port)
  await first.stop()
  t = await createInstallation((text) => `${text.replace('    timeZone: Europe/Berlin\n', '    timeZone: Europe/Berlin\n    features: [files]\n')}\noffice: { address: "http://127.0.0.1:${port}/", requireTls: false, key: { file: office-key } }\n`)
  await Bun.write(join(t.folder, 'office-key'), KEY)
  program = await t.start({ fetch: (url, init) => (url.startsWith(`http://127.0.0.1:${port}/`) ? fetch(url, init) : quietSignInService(url)) })
  shop = await addKey(program, 'finance', 'builder')
  olga = await addPerson(program, 'Olga', { finance: ['operator'], sales: ['operator'] })
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId: await installedRelease(program, { files }, 'finance'), actor: { kind: 'person', id: 'test' }, reason: 'It is tested' })
  if (result.kind === 'refused') throw new Error(result.message)
})
afterAll(async () => {
  await t?.drop()
  await open?.stop()
})

const troubles = async (area = AREA) => ((await call(program, olga, 'GET', `${area}/troubles`)).body.troubles as Array<{ code: string; message: string }>).filter(({ code }) => code === 'files.office_away').map(({ message }) => message)
const stateOf = async (run: string) => (await call(program, olga, 'GET', `${AREA}/runs/${run}`)).body.state as string
const begin = async (name: string): Promise<string> => {
  const { body } = await call(program, shop, 'POST', `${AREA}/files?name=${name}`, new Blob([fixture('old-office/rates.xls') as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
  const { status, body: run } = await call(program, shop, 'POST', `${AREA}/workflows/take-order/runs`, { input: { number: crypto.randomUUID(), file: body.id } })
  if (status !== 201) throw new Error(JSON.stringify(run))
  return run.runId
}

test('while the service is away, the operators hear it, a run with an old file waits, and it goes on when the service is back', async () => {
  await until('the operators', async () => (await troubles()).length === 1)
  expect(await troubles()).toEqual(['Files of old Office programs, such as ".doc" and ".xls", cannot be opened now: the service for it does not answer. Whoever reads such a file waits until it is back.'])
  // an area that takes no files has nothing to wait for
  expect(await troubles('/api/v1/areas/sales')).toEqual([])
  const run = await begin('order.xls')
  await Bun.sleep(6_000)
  expect(await stateOf(run)).toBe('running')
  open = service(port)
  await until('the end of the run', async () => ['done', 'failed'].includes(await stateOf(run)), 60_000)
  const events = ((await call(program, olga, 'GET', `${AREA}/runs/${run}/events`)).body.events as Array<{ event: Record<string, any> }>).map(({ event }) => event)
  expect(events.find(({ type }) => type === 'run.finished')?.output).toMatchObject({ total: '37.5', lines: [{ part: 'P-20', pieces: 3 }] })
  // the step was not told twice, and nothing of the file went into the record
  expect(events.filter(({ type }) => type === 'file.rows').length).toBe(2)
  expect(orders.map((order) => order.slice(0, 2))).toEqual([['rows', 'application/vnd.ms-excel'], ['rows', 'application/vnd.ms-excel']])
  await until('that the operators hear no more of it', async () => (await troubles()).length === 0, 40_000)
})

test.skipIf(Bun.which(OFFICE_COMMAND) === null)('with LibreOffice in the service, the run gets the cells of the old workbook', async () => {
  await open?.stop()
  open = serveOffice({ key: KEY, atOnce: 1, version: '1.0.0', listen: { host: '127.0.0.1', port }, onError: () => {}, reader: officeProcess(1) })
  const run = await begin('rates.xls')
  await until('the end of the run', async () => ['done', 'failed'].includes(await stateOf(run)), 60_000)
  const events = ((await call(program, olga, 'GET', `${AREA}/runs/${run}/events`)).body.events as Array<{ event: Record<string, any> }>).map(({ event }) => event)
  // another table than the package asks for: it was read, and has no such sheet
  expect(events.find(({ type }) => type === 'step.finished')?.problem?.message).toContain('results.lines.rows_of: ')
  expect(events.find(({ type }) => type === 'step.finished')?.problem?.message).not.toContain('nothing here opens it')
})
