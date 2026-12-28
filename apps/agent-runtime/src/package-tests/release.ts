/** The release that the tests of a package install: the package itself, in which nothing starts by itself. */
import { runnableOf, withRecordedSystems } from '@nexgile/agent-runtime/evals'
import { writePackage } from '@nexgile/agent-spec/files'
import { generateKeys, keySigner, signRelease, type Signer, type TrustedKey } from '@nexgile/agent-spec/release'
import { type AgentPackage, type PackageTest, testedBy, type Workflow } from '@nexgile/agent-spec/schema'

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
 * What all tests of a package install. Nothing starts by itself in it: a schedule or an event of the package would start a second run when
 * the time of a test goes on. The tests, their judges and the notes of people stay out, so that a mistake in one of them stops no other.
 */
function withoutStarts(pkg: AgentPackage): AgentPackage {
  const workflows = Object.entries(pkg.workflows).map(([id, one]): [string, Workflow] => [id, { ...one, triggers: [] }])
  return { ...pkg, workflows: Object.fromEntries(workflows), tests: {}, judges: {}, personas: {}, wishes: {}, notes: {} }
}

const BY_HAND = { id: 'test', kind: 'manual' as const }

export interface Tested extends Pick<ReturnType<typeof runnableOf>, 'workflow' | 'outputOf'> {
  archive: Uint8Array
  /** What the area of the test runs: the package that is installed, and a person can start what is tested. */
  inTest(installed: AgentPackage): AgentPackage
}

/** Signed releases of packages. One is enough for all tests of a package: a large one takes seconds to write, to check and to read. */
export class TestReleases {
  private readonly archives = new WeakMap<AgentPackage, Promise<Uint8Array>>()
  /** By the installed package and what is tested: many tests of one workflow share what the Runtime has made ready for it. */
  private readonly started = new WeakMap<AgentPackage, Map<string, AgentPackage>>()

  constructor(private readonly key: TestKey) {}

  async of(pkg: AgentPackage, test: PackageTest): Promise<Tested> {
    const { workflow, outputOf } = runnableOf(pkg, test)
    let archive = this.archives.get(pkg)
    if (!archive) {
      archive = this.write(pkg)
      this.archives.set(pkg, archive)
    }
    return { workflow, outputOf, archive: await archive, inTest: (installed) => this.start(installed, test) }
  }

  /** The workflow around one part alone is added here too, so that a package with as many workflows as it can have needs no place for it. */
  private start(installed: AgentPackage, test: PackageTest): AgentPackage {
    const all = this.started.get(installed) ?? new Map<string, AgentPackage>()
    this.started.set(installed, all)
    // a rule and an action can have the same id
    const { kind, id } = testedBy(test)
    const name = `${kind}:${id}${test.recorded ? ' recorded' : ''}${test.talk ? ' talk' : ''}`
    let started = all.get(name)
    if (!started) {
      const { pkg, workflow } = runnableOf(test.recorded ? withRecordedSystems(installed) : installed, test)
      // a person begins a conversation with a message, as they do outside of a test
      started = test.talk ? pkg : { ...pkg, workflows: { ...pkg.workflows, [workflow]: { ...pkg.workflows[workflow]!, triggers: [BY_HAND] } } }
      all.set(name, started)
    }
    return started
  }

  private async write(pkg: AgentPackage): Promise<Uint8Array> {
    const written = writePackage(withoutStarts(pkg))
    if (!written.ok) throw new Error(written.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
    const { files } = written
    const signed = await signRelease({ files, released_by: 'person:test', time: new Date(), signers: [this.key.signer] })
    if (!signed.ok) throw new Error(signed.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
    return signed.archive
  }
}
