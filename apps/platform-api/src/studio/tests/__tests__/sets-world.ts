/** Projects of Studio with sets out of real runs, as a made-up Runtime sends them (EVA-6). */
import { expect } from 'bun:test'
import { valueOfFile } from '@nexgile/agent-spec/files'
import { inJsonLines, saidOfRun, type SavedCase } from '@nexgile/agent-spec/make-tests'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import type { StudioLinkCaseSet } from '@nexgile/agent-spec/studio-link'
import {
  type StudioCaseDecide, StudioSavedKept, StudioSavedLooked, StudioSetChange, StudioTestCase, StudioTestCases, StudioTestFiles, StudioTests, StudioTestSet, type StudioFileInput, type StudioSetPart,
} from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { unitsWorld, type UnitsWorld } from '../../units/__tests__/units-world.ts'

export const DIGEST = 'c'.repeat(64)
/** The test that a Runtime makes of one run of the refund example. */
export const runTest = (n: number, over: { result?: string; amount?: string; letter?: string; workflow?: string; actions?: string } = {}): string => {
  const { result = 'booked', amount = `${100 + n}.00`, letter = `The lamp of order ${n} arrived broken. Ella Winter`, workflow = 'refund' } = over
  const actions = over.actions ?? (result === 'booked' ? `  actions:\n    - { action: book-refund, times: 1, with: { invoiceId: INV-${n}, amount: "${amount}" } }\n` : '')
  return `# Made from a real case. Its personal data was replaced by made-up data before it left the Runtime.
id: refund-${n}
title: A refund of ${amount} euros
workflow: ${workflow}
at: "2026-12-01T09:00:00Z"
start:
  ledgerly:
    invoices:
      - { invoiceId: INV-${n}, customerId: C-1, amount: "${amount}", status: paid }
input:
  invoiceId: INV-${n}
  letter: ${JSON.stringify(letter)}
expect:
  result: ${result}
${actions}`
}
export const idOf = (n: number): string => `c${n.toString(16).padStart(15, '0')}`
export type Row = StudioLinkCaseSet['rows'][number]
export const row = (n: number, says = 'confirmed', over: Parameters<typeof runTest>[1] & Partial<Row> = {}): Row => ({
  id: idOf(n), version: '1.0.0', digest: DIGEST, says, note: null, made: ['Ella Winter', `INV-${n}`], test: runTest(n, over), ...(over.note !== undefined && { note: over.note }), ...(over.test !== undefined && { test: over.test }), ...(over.digest && { digest: over.digest }),
})
/** Eight of them: four that people confirmed, one that was wrong and one that was taken back, and two of which nobody has said anything. */
export const EIGHT = [row(1), row(2), row(3, 'corrected'), row(4), row(5, 'wrong', { note: 'Paid twice. Ella Winter called.' }), row(6, 'taken_back'), row(7, 'open', { result: 'refused' }), row(8, 'something-new')]
export const part = (rows: Row[], over: Partial<StudioLinkCaseSet> = {}): StudioLinkCaseSet => ({
  id: Bun.randomUUIDv7(), name: 'Refunds of last month', package: 'refund', moved: -412, tests: rows.length, rows, isLast: true,
  replaced: [{ kind: 'name', values: 3, places: 12, made: ['Ella Winter', 'Jonas Sommer'] }, { kind: 'email', values: 1, places: 2, made: ['ella.winter@example.test'] }], ...over,
})

export interface SetsWorld {
  s: UnitsWorld
  olivia: Person
  adam: Person
  eddie: Person
  vera: Person
  runtime(name?: string, unitId?: string | null): Promise<MadeUpRuntime>
  /** What Studio answers: null when it has the part. */
  send(from: MadeUpRuntime, sent: unknown): Promise<string | null>
  project(title?: string, files?: StudioFileInput[]): Promise<string>
  /** A project with one set of these rows. */
  withSet(rows?: Row[], over?: Partial<StudioLinkCaseSet>): Promise<{ project: string; set: string; from: MadeUpRuntime; sent: StudioLinkCaseSet }>
  tests(project: string, rest: string, method?: string, body?: unknown, who?: Person): Promise<Answer>
  page(project: string, who?: Person): Promise<StudioTests>
  set(project: string, who?: Person): Promise<StudioTestSet>
  cases(project: string, set: string, query?: string, who?: Person): Promise<StudioTestCases>
  one(project: string, set: string, n: number, who?: Person): Promise<StudioTestCase>
  decide(project: string, set: string, n: number, body: Omit<StudioCaseDecide, 'revision'>, who?: Person): Promise<StudioTestCase>
  change(project: string, set: string, who?: Person): Promise<StudioSetChange>
  ask(project: string, set: string, as?: StudioSetPart, who?: Person): Promise<StudioTestSet>
  accept(project: string, set: string, who?: Person): Promise<StudioTestSet>
  files(project: string, part?: 'open' | 'locked', who?: Person): Promise<StudioTestFiles>
  /** The text of a saved set. */
  save(project: string, set: string, query?: string, who?: Person): Promise<string>
  look(project: string, file: string | Uint8Array, set?: string, who?: Person): Promise<StudioSavedLooked>
  keep(project: string, file: string | Uint8Array, body?: Record<string, unknown>, who?: Person): Promise<StudioSavedKept>
}
/** These runs as rows of a set in a project of any world: a file brings them, an editor proposes them, and somebody who may decide accepts them. */
export async function withRealRuns(call: (who: 'editor' | 'admin', method: string, rest: string, body?: unknown) => Promise<Answer>, rows: readonly Row[], as: StudioSetPart = 'rows'): Promise<string> {
  const ok = async (asked: Promise<Answer>) => {
    const answer = await asked
    if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 500)}`)
    return answer.body
  }
  const cases = rows.map(({ id, test, says, version, digest, note, made }): SavedCase => {
    const { input, ...rest } = valueOfFile('tests/case.yaml', new TextEncoder().encode(test)) as PackageTest & { input: Record<string, never> }
    const said = saidOfRun(rest as PackageTest)
    return { nexgile_case: 1, id, tests: { kind: 'runs', id: 'refund' }, state: 'ready', because: null, locked: false, input, start: null, day: said[0]!.day, said, right: said[0]!.decision, who: 'person', note: '', decided_by: null, decided_at: null, run: { test: rest as never, says, version, digest, note, made } }
  })
  const content = packed(inJsonLines(cases))
  const { seen, problems } = await ok(call('admin', 'POST', '/saved/look', { content }))
  if (seen === null) throw new Error(JSON.stringify(problems))
  const { setId } = await ok(call('admin', 'POST', '/saved', { content, seen, title: 'Real runs' }))
  await ok(call('editor', 'POST', `/sets/${setId}/change`, { as }))
  await ok(call('admin', 'POST', `/sets/${setId}/change/accept`, { seen: (await ok(call('admin', 'GET', `/sets/${setId}/change`))).seen }))
  return setId
}

export const packed = (file: string | Uint8Array): string => Buffer.from(Bun.gzipSync(typeof file === 'string' ? new TextEncoder().encode(file) : new Uint8Array(file))).toString('base64')
export const refusal = ({ status, body }: Answer) => [status, body?.error?.code, body?.error?.details?.reason ?? null]

export async function setsWorld(tag: string): Promise<SetsWorld> {
  const s = await unitsWorld(tag)
  const { owner: olivia, admin: adam, editor: eddie, viewer: vera } = s.c.members.A
  let paired = 0
  const ok = async (asked: Promise<Answer>, status = 200): Promise<any> => {
    const answer = await asked
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const world: SetsWorld = {
    s, olivia, adam, eddie, vera,
    async runtime(name = 'Finance', unitId = null) {
      const { pairing } = (await s.ok(olivia, 'POST', '/runtimes', { name, unitId })) as { pairing: { code: string } }
      const program = new MadeUpRuntime(s.w, s.w.clock)
      // an address may try ten codes in a minute
      expect((await program.pair(pairing.code, {}, `10.0.${tag.length}.${++paired}`)).status).toBe(200)
      return program
    },
    async send(from, sent) {
      s.w.clock.now += 1_000
      const answer = await from.send('POST', '/case-sets', JSON.stringify(sent))
      expect([answer.status, answer.body]).toEqual([200, { problem: answer.body.problem }])
      return answer.body.problem
    },
    project: (title = 'Refunds', files = REFUND) => s.project(title, eddie, { files }),
    async withSet(rows = EIGHT, over = {}) {
      const project = await world.project()
      const from = await world.runtime()
      const sent = part(rows, over)
      expect(await world.send(from, sent)).toBeNull()
      return { project, set: (await world.set(project)).id, from, sent }
    },
    tests(project, rest, method = 'GET', body, who = adam) {
      // a person may look at 30 files in a minute, and these tests are faster than a person
      s.w.clock.now += 5_000
      return s.call(who, method, `/projects/${project}/tests${rest}`, body)
    },
    page: async (project, who) => StudioTests.parse(await ok(world.tests(project, '', 'GET', undefined, who))),
    async set(project, who) {
      const { sets } = await world.page(project, who)
      expect(sets).toHaveLength(1)
      return sets[0]!
    },
    cases: async (project, set, query = '', who) => StudioTestCases.parse(await ok(world.tests(project, `/sets/${set}/cases${query}`, 'GET', undefined, who))),
    one: async (project, set, n, who) => (await world.cases(project, set, '', who)).cases.find(({ id }) => id === idOf(n))!,
    async decide(project, set, n, body, who = adam) {
      const { revision } = await world.one(project, set, n)
      return StudioTestCase.parse(await ok(world.tests(project, `/sets/${set}/cases/${idOf(n)}`, 'POST', { revision, ...body }, who)))
    },
    change: async (project, set, who) => StudioSetChange.parse(await ok(world.tests(project, `/sets/${set}/change`, 'GET', undefined, who))),
    ask: async (project, set, as = 'rows', who = eddie) => StudioTestSet.parse(await ok(world.tests(project, `/sets/${set}/change`, 'POST', { as }, who))),
    async accept(project, set, who = adam) {
      const { seen } = await world.change(project, set, who)
      return StudioTestSet.parse(await ok(world.tests(project, `/sets/${set}/change/accept`, 'POST', { seen }, who)))
    },
    files: async (project, which = 'open', who) => StudioTestFiles.parse(await ok(world.tests(project, `/files?part=${which}`, 'GET', undefined, who))),
    async save(project, set, query = 'as=csv', who) {
      const answer = await world.tests(project, `/sets/${set}/file?${query}`, 'GET', undefined, who)
      expect([answer.status, answer.status === 200 ? '' : answer.text]).toEqual([200, ''])
      return answer.text
    },
    look: async (project, file, setId, who) => StudioSavedLooked.parse(await ok(world.tests(project, '/saved/look', 'POST', { content: packed(file), ...(setId && { setId }) }, who))),
    async keep(project, file, body = {}, who) {
      const { seen } = await world.look(project, file, body.setId as string | undefined, who)
      expect(seen).not.toBeNull()
      return StudioSavedKept.parse(await ok(world.tests(project, '/saved', 'POST', { content: packed(file), seen, ...body }, who)))
    },
  }
  return world
}
