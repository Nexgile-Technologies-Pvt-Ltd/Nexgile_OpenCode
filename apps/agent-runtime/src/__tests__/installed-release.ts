/** Real releases of the example "refund" for the tests of the program, signed with the key that every installation trusts. */
import { testRelease, type TestReleaseOptions } from '@nexgile/agent-runtime/releases/testing'
import type { Program } from '../program.ts'
import { RELEASE_KEY } from './test-program.ts'

let count = 0

/** Each has a version of its own. */
export const newRelease = (options: TestReleaseOptions = {}): Promise<Uint8Array> => testRelease(RELEASE_KEY, { version: `1.0.${count++}`, ...options })

/** The id of a release that is new in the area. */
export async function installedRelease(program: Program, options: TestReleaseOptions = {}, areaId = 'finance'): Promise<string> {
  const result = await program.runtime.releases.install({ areaId, archive: await newRelease(options), actor: { kind: 'person', id: 'test' }, from: 'test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return result.release.id
}
