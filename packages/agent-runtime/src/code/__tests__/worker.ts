/** A Runtime as a process of its own, for the tests that kill one: `bun worker.ts <settings as JSON>`. Its runs do nothing but let programs run. */
import type { DurableContext, Json, RunScope } from '../../contracts/index.ts'
import { RemoteBoxes } from '../../box/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues } from '../../content-checks/index.ts'
import { PostgresEngine } from '../../engine/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { StoredStops } from '../../stops/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { type CodeAnswer, CodeDesk, runCode } from '../index.ts'

export interface WorkerSettings {
  url: string
  folder: string
  workerId: string
  /** Of the service of the boxes. */
  address: string
  key: string
  /** Runs that it begins, if they are not there. */
  start?: Work[]
}

export const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
export const PROGRAMS = 'programs@1'
export type Work = { scope: RunScope; programs: string[] }

const clock = { now: () => new Date() }

/** Opens an engine whose runs let their programs run, one after the other, each with the files of the one before. */
export async function openRuntime({ url, folder, workerId, address, key }: WorkerSettings) {
  const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true })
  const record = new StoredRunRecord({ store, clock, keys: KEYS })
  const stops = new StoredStops({ store, record, clock })
  const content = createContentChecks({ values: storedHiddenValues({ store, keys: KEYS }), policyOf: () => DEFAULT_CONTENT_POLICY })
  const desk = new CodeDesk({ store, clock, record, content, stops, boxes: new RemoteBoxes({ address, key }), isHere: () => true })
  const engine = new PostgresEngine({ databaseUrl: url, objects: store.objects, workerId, beatEveryMs: 100, deadAfterMs: 1_000, lookEveryMs: 50, maxInterruptions: 1_000 })
  engine.register(PROGRAMS, async (ctx: DurableContext, input: Json) => {
    const { scope, programs } = input as unknown as Work
    const answers: CodeAnswer[] = []
    for (const [index, program] of programs.entries()) {
      const before = answers.at(-1)
      const files = before?.kind === 'ended' ? before.files.map(({ name, content: bytes }) => ({ name, bytes: new Uint8Array(Buffer.from(bytes, 'base64')) })) : []
      answers.push(await runCode(desk, { ctx, scope, actor: { kind: 'workflow', id: 'refund' }, workflowId: 'refund', agentId: null, step: `step-${index}`, key: `step-${index}`, writtenBy: 'agent', language: 'python', program, files }))
    }
    return answers as unknown as Json
  })
  await engine.open()
  return { store, record, stops, desk, engine, close: async (graceMs = 0) => (await engine.close({ graceMs }), await store.close()) }
}

if (import.meta.main) {
  const settings = JSON.parse(process.argv[2]!) as WorkerSettings
  const { engine } = await openRuntime(settings)
  await Promise.all((settings.start ?? []).map((work) => engine.start({ runId: work.scope.runId, program: PROGRAMS, input: work as unknown as Json })))
}
