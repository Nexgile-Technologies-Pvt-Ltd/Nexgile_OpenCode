/** Files that somebody has handed in to begin a run with, for tests of the routes. */
import type { FileRow } from '@nexgile/agent-runtime/store'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import type { TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'

/** A program that nobody has a key for. */
const SOMEBODY: TestCaller = { id: 'key-of-somebody', headers: { authorization: '' } }

/** `text` null: only its place is there, and none of its bytes. */
export async function handedIn(program: Program, by: TestCaller = SOMEBODY, text: string | null = 'Dear all'): Promise<FileRow> {
  const { files } = program.runtime
  const giver = { kind: 'authorization' in by.headers ? ('api' as const) : ('person' as const), id: by.id }
  const bytes = new TextEncoder().encode(text ?? 'Dear all')
  const begun = await files.begin({ areaId: 'finance', by: giver, name: 'letter.txt', size: bytes.length })
  if (begun.kind === 'refused') throw new Error(begun.message)
  if (text === null) return begun.file
  const received = await files.receive({ areaId: 'finance', id: begun.file.id, by: giver, from: 0, bytes: (async function* () { yield bytes })() })
  if (received.kind === 'refused') throw new Error(received.message)
  return files.whenLookedAt('finance', received.file, 5_000)
}

const active = new WeakSet<Program>()
/** One with which a run has begun. */
export async function fileOfRun(program: Program): Promise<string> {
  if (!active.has(program)) {
    active.add(program)
    const releaseId = await installedRelease(program, { files: packageOf(workflow({ id: 'letters', more: '    letter: { type: string, format: file }\n' }), 'letters') })
    const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (result.kind === 'refused') throw new Error(result.message)
  }
  const { id } = await handedIn(program)
  const result = await program.runtime.starts.start({ areaId: 'finance', workflow: 'letters', input: { order: crypto.randomUUID(), letter: id }, by: { kind: 'api', id: SOMEBODY.id } })
  if (result.kind === 'refused') throw new Error(result.message)
  return id
}
