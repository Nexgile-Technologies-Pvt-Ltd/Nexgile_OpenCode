/** The release that the tests of a package install: the package itself, in which nothing starts by itself. */
import { type OtherInTest, runnableOf, withMadeUpRows, withRecordedSystems } from '@nexgile/agent-runtime/evals'
import { readPackage, writePackage } from '@nexgile/agent-spec/files'
import { madeUpRows } from '@nexgile/agent-spec/own-tables'
import { generateKeys, keySigner, signRelease, type Signer, type TrustedKey } from '@nexgile/agent-spec/release'
import { type AgentPackage, judgesOfWork, type PackageTest, SCRIPT_LANGUAGES, scriptsOfWork, testedBy, type Workflow } from '@nexgile/agent-spec/schema'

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
 * the time of a test goes on. The tests, their judges and the notes of people stay out, so that a mistake in one of them stops no other. A judge
 * that a step asks while it works stays, and what is left of the scripts is what a step or such a judge runs.
 */
export function withoutStarts(pkg: AgentPackage): AgentPackage {
  // the window of an agent for people without an account begins the case by hand when somebody wants a person. The package cannot be installed without this start
  const handedOver = new Set(Object.values(pkg.agents).flatMap(({ chat }) => chat?.public?.hand_over?.workflow ?? []))
  const workflows = Object.entries(pkg.workflows).map(([id, one]): [string, Workflow] => [id, { ...one, triggers: handedOver.has(id) ? one.triggers.filter(({ kind }) => kind === 'manual') : [] }])
  const [asked, scripts] = [judgesOfWork(pkg), scriptsOfWork(pkg)]
  const only = <One>(all: Readonly<Record<string, One>>, isKept: (id: string) => boolean): Record<string, One> => Object.fromEntries(Object.entries(all).filter(([id]) => isKept(id)))
  const [python, javascript] = SCRIPT_LANGUAGES.map((language) => only<string>(pkg[language], (id) => scripts[language].includes(id)))
  const judges = only(pkg.judges, (id) => asked.has(id))
  return { ...pkg, workflows: Object.fromEntries(workflows), tests: {}, judges, python: python!, javascript: javascript!, personas: {}, wishes: {}, notes: {} }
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

  /** The same for those tests that make up the rows of tables, by what they begin with. */
  private readonly withRows = new WeakMap<object, WeakMap<AgentPackage, Map<string, AgentPackage>>>()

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

  /** Of another package that the tested one uses. One that only stands in has nothing in its file: what it answers is added where it is loaded. */
  ofOther({ package: name, version, real }: OtherInTest): Promise<Uint8Array> {
    const pkg = real ?? this.empty(name, version)
    let archive = this.archives.get(pkg)
    if (!archive) this.archives.set(pkg, (archive = this.write(pkg)))
    return archive
  }

  private readonly emptyOnes = new Map<string, AgentPackage>()
  private empty(name: string, version: string): AgentPackage {
    const key = `${name} ${version}`
    let pkg = this.emptyOnes.get(key)
    if (!pkg) {
      const manifest = `format: nexgile.agents/v1\nname: ${name}\nversion: "${version}"\ntitle: ${name}\ndescription: It stands in for this package in a test.\nowner: role:operator\n`
      const nothing = 'id: nothing\ntitle: Nothing\ntime_zone: UTC\ncase: { key: "${run.id}" }\ntriggers: []\ninput: { type: object, properties: {} }\nsteps:\n  - { id: done, title: Done, kind: end, result: done }\ndeadline: 1d\n'
      const read = readPackage(new Map(Object.entries({ 'agent-package.yaml': manifest, 'workflows/nothing.yaml': nothing }).map(([path, text]) => [path, new TextEncoder().encode(text)])))
      if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
      this.emptyOnes.set(key, (pkg = read.package.model))
    }
    return pkg
  }

  /** The workflow around one part alone is added here too, so that a package with as many workflows as it can have needs no place for it. */
  private start(installed: AgentPackage, test: PackageTest): AgentPackage {
    const { start } = test
    // each test with rows of its own runs another package than the next one
    const startedBy = start !== undefined && madeUpRows(installed, test).size > 0 ? (this.withRows.get(start) ?? new WeakMap<AgentPackage, Map<string, AgentPackage>>()) : this.started
    if (startedBy !== this.started) this.withRows.set(start!, startedBy)
    const all = startedBy.get(installed) ?? new Map<string, AgentPackage>()
    startedBy.set(installed, all)
    // a rule and an action can have the same id
    const { kind, id } = testedBy(test)
    const name = `${kind}:${id}${test.recorded ? ' recorded' : ''}${test.talk ? ' talk' : ''}`
    let started = all.get(name)
    if (!started) {
      const { pkg, workflow } = runnableOf(withRecordedSystems(withMadeUpRows(installed, test), test), test)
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
