/** The release that a test installs: the package itself, in which nothing starts by itself. */
import { runnableOf } from '@nexgile/agent-runtime/evals'
import { writePackage } from '@nexgile/agent-spec/files'
import { digestPackage, generateKeys, keySigner, signRelease, type Signer, type TrustedKey } from '@nexgile/agent-spec/release'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'

/** A key for this one program: it signs what the program tests, nobody else trusts it, and it is gone with the process. */
export interface TestKey {
  signer: Signer
  trust: TrustedKey
}

export async function throwawayKey(): Promise<TestKey> {
  const { public_key, private_key } = await generateKeys()
  const key = await keySigner(private_key)
  if (!key.ok) throw new Error(key.message)
  return { signer: key.signer, trust: { name: 'This test', public_key, state: 'active' } }
}

/**
 * The package with one start: a person starts what is tested. A schedule or an event of the package would start a second run when the time
 * of the test goes on. A workflow that another one starts needs none. The tests stay out, so that a mistake in one of them stops no other.
 */
export function startedByHand(pkg: AgentPackage, workflow: string): AgentPackage {
  const workflows = Object.entries(pkg.workflows).map(([id, one]) => [id, { ...one, triggers: id === workflow ? [{ id: 'test', kind: 'manual' as const }] : [] }] as const)
  return { ...pkg, workflows: Object.fromEntries(workflows), tests: {} }
}

export interface Tested extends ReturnType<typeof runnableOf> {
  archive: Uint8Array
}

/** Signed releases of packages, one for each thing that is tested. */
export class TestReleases {
  private readonly made = new WeakMap<AgentPackage, Map<string, Promise<Tested>>>()

  constructor(private readonly key: TestKey) {}

  of(pkg: AgentPackage, test: PackageTest): Promise<Tested> {
    const runnable = runnableOf(pkg, test)
    const own = this.made.get(pkg) ?? new Map<string, Promise<Tested>>()
    this.made.set(pkg, own)
    // the input of a test of one part alone says which fields its step gets
    const name = runnable.pkg === pkg ? runnable.workflow : `test ${test.id}`
    const found = own.get(name)
    if (found) return found.then(({ archive }) => ({ ...runnable, archive }))
    const making = this.make(runnable)
    own.set(name, making)
    return making
  }

  private async make(runnable: ReturnType<typeof runnableOf>): Promise<Tested> {
    const written = writePackage(startedByHand(runnable.pkg, runnable.workflow))
    if (!written.ok) throw new Error(written.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
    const { files } = written
    const signed = await signRelease({ files, released_by: 'person:test', time: new Date(), signers: [this.key.signer] })
    if (!signed.ok) throw new Error(signed.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
    return { ...runnable, archive: signed.archive }
  }
}

/** What a report says was tested: the package as its files are, without the start that a test gives it. */
export const digestOf = async (files: ReadonlyMap<string, Uint8Array>): Promise<string> => {
  const digest = await digestPackage(files)
  if (!digest.ok) throw new Error(digest.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return digest.digest
}
