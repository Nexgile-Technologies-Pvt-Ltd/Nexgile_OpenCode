/**
 * The example "signed-contract" in the real program (FIL-5): a made-up archive that gives contracts and takes them signed, and the person who says yes.
 */
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { DEV_FILELY, type FilelyFile, type FilelyState, type World } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { type TestInstallation, withFeatures } from './test-program.ts'

export const AREA = '/api/v1/areas/finance'
export const FOLDER = 'Contracts 2027'

/** A real PDF whose text says who has signed it. */
export const contract = (text: string, by: string | null = 'Jo Miller'): Uint8Array => pdfFile([{ lines: [text, ...(by === null ? [] : [`Signed by: ${by}`])] }])
/** A file with which the archive begins. Its number there is `doc-1001` for the first one, and one more for each after it. */
export const inTray = (name: string, bytes: Uint8Array, type = 'application/pdf') => ({ folder: 'Tray', name, type, base64: Buffer.from(bytes).toString('base64') })

export const forContracts = (world: World, { features = ['files'], content = '', at }: { features?: Parameters<typeof withFeatures>; content?: string; /** The port at which other systems reach the Runtime. */ at?: number } = {}) => (text: string): string =>
  `${withFeatures(...features)(at === undefined ? text : text.replace('https://tools.example.com/agents', `http://127.0.0.1:${at}/agents`).replace('127.0.0.1:0', `127.0.0.1:${at}`))
    .replace('    roles:\n', `    connectionHosts: [127.0.0.1]\n    connections:\n      archive: { kind: http, settings: { url: "${world.urls.filely}", sign_in: { header: X-Api-Key } }, secret: { env: ARCHIVE_KEY } }\n${content}    roles:\n`)
    .replace('https://studio.example.com', 'http://127.0.0.1:1')}\nnetwork: { noProxy: [127.0.0.1] }\n`
export const KEYS = DEV_FILELY.apiKeys

export type FilesChange = NonNullable<Parameters<typeof installedRelease>[1]>['change']

/** The release as an administrator has it on. The word of the refusal, when there is one. */
export async function activated(program: Program, { owner }: Pick<TestInstallation, 'owner'>, change: FilesChange = {}): Promise<string | null> {
  const releaseId = await installedRelease(program, { files: exampleFiles('signed-contract'), change })
  const [{ digest }] = (await owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
  await openConnections(program.runtime.store, 'finance', (await program.runtime.releases.load('finance', digest))!)
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  return active.kind === 'refused' ? active.message : null
}

export interface Desk {
  olga: TestCaller
  /** Says yes. */
  lea: TestCaller
  /** Of another area. */
  sven: TestCaller
}
export async function people(program: Program): Promise<Desk> {
  const [olga, lea, sven] = await Promise.all([addPerson(program, 'Olga', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['legal-desk'] }), addPerson(program, 'Sven', { sales: ['operator'] })])
  return { olga: olga!, lea: lea!, sven: sven! }
}

/** What a test does with the program and with the archive. */
export function atDesk(program: () => Pick<Program, 'url'>, desk: () => Desk, world: () => World) {
  const ask = async (who: TestCaller, method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await call(program() as Program, who, method, `${AREA}${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  const eventsOf = async (runId: string): Promise<any[]> => (await ask(desk().olga, 'GET', `/runs/${runId}/events?limit=200`)).events.map(({ event }: any) => event)
  const tools = {
    ask,
    eventsOf,
    begin: async (id: string, folder = FOLDER): Promise<string> => (await ask(desk().olga, 'POST', '/workflows/file-signed-contract/runs', { input: { id, folder } })).runId,
    /** The run as soon as it waits for somebody, or when it is over. */
    async atRest(runId: string, after: readonly string[] = []): Promise<any> {
      for (const last = Date.now() + 60_000; ; await Bun.sleep(40)) {
        const run = await ask(desk().olga, 'GET', `/runs/${runId}`)
        if (run.endedAt !== null || run.waitsFor.some(({ id }: { id: string }) => !after.includes(id))) return run
        if (Date.now() > last) throw new Error(`The run ${runId} waits for nobody: ${JSON.stringify([run, (await eventsOf(runId)).slice(-4)])}`)
      }
    },
    /** What was refused or went wrong in a run, in the words of the record. */
    whyFailed: async (runId: string): Promise<string> => (await eventsOf(runId)).flatMap(({ problem }) => (problem ? [`${problem.code}: ${problem.message}`] : [])).join('\n'),
    /** Says yes to whatever this run asks, until it is over. */
    async toTheEnd(runId: string, answer: 'yes' | 'no' = 'yes'): Promise<any> {
      const said: string[] = []
      for (;;) {
        const run = await tools.atRest(runId, said)
        if (run.endedAt !== null) return run
        for (const { id } of run.waitsFor.filter(({ id }: { id: string }) => !said.includes(id))) {
          await ask(desk().lea, 'POST', `/approvals/${id}/decide`, { answer, ...(answer === 'no' && { reason: 'Not this one.' }) })
          said.push(id)
        }
      }
    },
    /** What the archive has in the folder. */
    filed: (folder = FOLDER): FilelyFile[] => (world().state().filely as FilelyState).files.filter((file) => file.folder === folder),
    async bytesOf(id: string, who = desk().olga): Promise<Uint8Array> {
      const response = await fetch(`${program().url}${AREA}/files/${id}/content`, { headers: who.headers })
      if (response.status !== 200) throw new Error(`${response.status} ${await response.text()}`)
      return new Uint8Array(await response.arrayBuffer())
    },
    /** The next calls to the archive go wrong in this way. */
    async fault(order: Record<string, unknown> | null): Promise<void> {
      const response = await fetch(`${world().url}/_dev/faults`, order === null ? { method: 'DELETE' } : { method: 'POST', body: JSON.stringify({ system: 'filely', ...order }) })
      if (!response.ok) throw new Error(await response.text())
    },
  }
  return tools
}
