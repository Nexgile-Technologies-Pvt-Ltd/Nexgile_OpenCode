/** Projects of Studio that can be released, on the two organisations of the tests of the map (STU-8). The reports are made up: no model ran. */
import { expect } from 'bun:test'
import { madeUpPart } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import { digestPackage } from '@nexgile/agent-spec/release'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import { makeReport, writeReport, type ReportInput, type TestedRun } from '@nexgile/agent-spec/test-report'
import {
  StudioPackage, StudioProject, StudioRelease, StudioReleaseConflict, StudioReleaseDetails, StudioReleaseList, StudioReleasePage, StudioSigning, StudioTestReport, type StudioFileInput, type StudioReleaseNeedCode,
} from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { mapWorld, REFUND, type MapWorld } from '../../ontology/__tests__/map-world.ts'

export const DAY = 86_400_000
export const HEAD = 'agent-package.yaml'
/** The entries of the example, an object, two reads, a rule and an action that cannot be taken back. */
export const ENTRIES = ['object/invoice', 'read/get-invoice', 'read/get-refund', 'rule/refund-allowed', 'action/book-refund']
export type PackageFiles = Map<string, Uint8Array>
export const textOf = (files: PackageFiles, path: string): string => new TextDecoder().decode(files.get(path))

/** What a report says other than that everything passed. `failed`: tests that failed in one of three runs. */
export interface ReportOptions extends Partial<Omit<ReportInput, 'package' | 'digest' | 'parts' | 'locked'>> {
  at?: Date
  failed?: string[]
  locked?: readonly PackageTest[]
  /** The version that ran the same cases. */
  before?: { version: string; digest: string }
  costUsd?: string
  models?: Record<string, string>
  /** In a package with a team: the tests that one agent alone does not pass. */
  aloneFails?: string[]
  /** What the judges said in each of the three runs of each test. */
  judges?: readonly JudgeResult[][]
  /** How a test found groups of people treated, by its id. */
  alike?: Readonly<Record<string, NonNullable<TestedRun['alike']>>>
}

export async function reportOf(files: PackageFiles, options: ReportOptions): Promise<Uint8Array> {
  const { at = new Date(), failed = [], locked = [], before, costUsd = '0.01', models = { main: 'made-up' }, aloneFails, judges, alike = {}, ...more } = options
  const [read, digest] = [readPackage(files), await digestPackage(files)]
  if (!read.ok || !digest.ok) throw new Error('nobody can test this package')
  const pkg = read.package.model
  const runs = (cost: string, bad: readonly string[]): TestedRun[] =>
    [...Object.keys(pkg.tests), ...locked.map(({ id }) => id)].flatMap((test) => [1, 2, 3].map((run) => {
      const isBad = run === 2 && bad.includes(test)
      return { test, result: isBad ? 'failed' as const : 'passed' as const, failures: isBad ? [{ check: 'result', forbidden: false, step: null, message: `${test} ended as "refused", and "booked" was expected.` }] : [], problem: null, costUsd: cost, ms: 900, ...(judges && { judges: judges[run - 1]! }), ...(run === 1 && alike[test] && { alike: alike[test] }) }
    }))
  const part = { ...madeUpPart(pkg, models, at), results: runs(costUsd, failed), before: before ? { ...before, results: runs('0.01', []) } : null }
  return writeReport(await makeReport({ package: pkg, digest: digest.digest, locked, parts: [part], ...(aloneFails && { oneAgent: { outcome: 'compared' as const, message: null, results: runs('0.004', aloneFails).map((run) => ({ ...run, ms: 400 })) } }), madeAt: at, madeBy: 'person:tester@acme.test', program: { name: 'nexgile-agents', version: '0.1.0' }, ...more }))
}

/** The example with a second agent that reads the letter too. */
export function teamOf(files: readonly StudioFileInput[]): StudioFileInput[] {
  const second = (text: string) => text.replaceAll('letter-reader', 'second-look').replace('id: read-letter', 'id: look-again')
  return files.flatMap((file) => {
    switch (file.path) {
      case 'agents/letter-reader.yaml': return [file, { ...file, path: 'agents/second-look.yaml', content: second(file.content) }]
      case 'policies/refund.cedar': return { ...file, content: `${file.content}\n${second(file.content)}` }
      case 'workflows/refund.yaml': return { ...file, content: file.content.replace(/ {2}- id: read-letter\n[\s\S]*?(?= {2}- id: invoice\n)/, (step) => step + second(step)) }
      default: return file
    }
  })
}

export interface ReleasesWorld {
  m: MapWorld
  /** A call about releases of a project of A: `/release`, `/releases/…`. */
  call(who: Person, method: string, id: string, rest: string, body?: unknown): Promise<Answer>
  signing(who: Person, method: string, rest?: string, body?: unknown): Promise<Answer>
  /** The files of the newest version, as they are signed. */
  files(id: string, who?: Person): Promise<{ version: number; files: PackageFiles }>
  /** A project of A's editor with every entry of its map approved. */
  approved(files?: StudioFileInput[]): Promise<string>
  /** The same, with tests that passed: only the request is missing. */
  ready(files?: StudioFileInput[]): Promise<string>
  /** Two settled cases of a set of the rule `refund-allowed`, which only who approves may read. */
  lockedCases(id: string): Promise<PackageTest[]>
  addReport(id: string, options?: ReportOptions, who?: Person): Promise<StudioTestReport>
  page(id: string, who?: Person): Promise<StudioReleasePage>
  /** What is missing now, by its code. */
  missing(id: string): Promise<StudioReleaseNeedCode[]>
  ask(id: string, body?: Record<string, unknown>, who?: Person): Promise<StudioRelease>
  get(id: string, releaseId: string, who?: Person): Promise<StudioReleaseDetails>
  list(id: string, query?: string): Promise<StudioReleaseList>
  approve(id: string, releaseId: string, who?: Person, body?: Record<string, unknown>): Promise<StudioRelease>
  sign(id: string, releaseId: string, who?: Person, body?: Record<string, unknown>): Promise<StudioRelease>
  key(who?: Person): Promise<StudioSigning>
  /** A key that Studio keeps, unless there is one. */
  haveKey(): Promise<StudioSigning>
  file(id: string, releaseId: string, who?: Person): Promise<Uint8Array>
  /** A new number in the package, which is a change of the editor. */
  number(id: string, version: string, who?: Person): Promise<number>
  /** A 409 of a step. */
  conflict(asked: Promise<Answer>): Promise<StudioReleaseConflict & { message: string }>
  refused(asked: Promise<Answer>): Promise<{ status: number; code: string; message: string; details: Record<string, unknown> | undefined }>
  /** Signs in again, because approving and signing need it. */
  fresh(who: Person): Promise<Person>
}

export async function releasesWorld(tag: string): Promise<ReleasesWorld> {
  const m = await mapWorld(tag)
  const { A } = m.c.members
  const base = `/api/v1/orgs/${m.c.orgA.id}/studio`
  const ok = async (asked: Promise<Answer>, status = 200): Promise<unknown> => {
    const answer = await asked
    expect([answer.status, answer.text.slice(0, 900)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const world: ReleasesWorld = {
    m,
    call: (who, method, id, rest, body) => m.w.call(who, method, `${base}/projects/${id}${rest}`, body),
    signing: (who, method, rest = '', body) => m.w.call(who, method, `${base}/signing${rest}`, body),
    async files(id, who = A.viewer) {
      const { version } = StudioProject.parse(await ok(m.w.call(who, 'GET', `${base}/projects/${id}`)))
      const { files } = StudioPackage.parse(await ok(m.w.call(who, 'GET', `${base}/projects/${id}/versions/${version}/package`)))
      return { version, files: new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)])) }
    },
    async approved(files = REFUND) {
      const id = await m.project(files)
      for (const key of ENTRIES) await m.approve(id, key, A.admin)
      await m.approve(id, 'action/book-refund', A.owner)
      return id
    },
    async ready(files) {
      const id = await world.approved(files)
      await world.addReport(id)
      return id
    },
    async lockedCases(id) {
      const sets = `${base}/projects/${id}/tests`
      const { id: set } = (await ok(m.w.call(A.admin, 'POST', `${sets}/sets`, { title: 'Last year', tests: { kind: 'rule', id: 'refund-allowed' } }), 201)) as { id: string }
      const reading = { input: { amount: { column: 'Amount' }, status: { column: 'Status' } }, decision: { allowed: { column: 'Allowed' } }, writing: { decimal: '.', days: 'ymd' }, personal: {} }
      const content = Buffer.from('Amount;Status;Allowed\n1200.00;paid;true\n6000.00;paid;false\n').toString('base64')
      const { read } = (await ok(m.w.call(A.admin, 'POST', `${sets}/sets/${set}/past/look`, { content, reading }))) as { read: { seen: unknown } }
      await ok(m.w.call(A.admin, 'POST', `${sets}/sets/${set}/past`, { content, reading, seen: read.seen }))
      const { cases } = (await ok(m.w.call(A.admin, 'GET', `${sets}/sets/${set}/cases`))) as { cases: Array<{ id: string }> }
      await ok(m.w.call(A.admin, 'POST', `${sets}/sets/${set}/locks`, { cases: cases.map((one) => one.id), locked: true }))
      return ((await ok(m.w.call(A.admin, 'GET', `${sets}/files?part=locked`))) as { tests: PackageTest[] }).tests
    },
    async addReport(id, options = {}, who = A.editor) {
      const report = await reportOf((await world.files(id)).files, { at: new Date(m.w.clock.now - 3_600_000), ...options })
      return StudioTestReport.parse(await ok(world.call(who, 'POST', id, '/test-reports', { content: Buffer.from(report).toString('base64') }), 201))
    },
    page: async (id, who = A.admin) => StudioReleasePage.parse(await ok(world.call(who, 'GET', id, '/release'))),
    missing: async (id) => (await world.page(id)).needs.filter((need) => !need.ok).map(({ code }) => code),
    async ask(id, body = {}, who = A.editor) {
      const { version } = await world.files(id, who)
      return StudioRelease.parse(await ok(world.call(who, 'POST', id, '/releases', { version, words: 'A lower limit for refunds.', ...body }), 201))
    },
    get: async (id, releaseId, who = A.admin) => StudioReleaseDetails.parse(await ok(world.call(who, 'GET', id, `/releases/${releaseId}`))),
    list: async (id, query = '') => StudioReleaseList.parse(await ok(world.call(A.viewer, 'GET', id, `/releases${query}`))),
    async approve(id, releaseId, who = A.admin, body = {}) {
      const { report } = await world.get(id, releaseId, who)
      return StudioRelease.parse(await ok(world.call(who, 'POST', id, `/releases/${releaseId}/approve`, { words: 'I read every change and the tests.', report: report!.id, ...body })))
    },
    async sign(id, releaseId, who = A.owner, body = {}) {
      const { key } = await world.key(who)
      return StudioRelease.parse(await ok(world.call(who, 'POST', id, `/releases/${releaseId}/sign`, { keyId: key!.id, ...body })))
    },
    key: async (who = A.viewer) => StudioSigning.parse(await ok(world.signing(who, 'GET'))),
    async haveKey() {
      const now = await world.key()
      return now.key ? now : StudioSigning.parse(await ok(world.signing(A.owner, 'POST', '/key', { heldBy: 'studio', name: 'Acme releases', instead: null })))
    },
    async file(id, releaseId, who = A.viewer) {
      const answer = await m.w.fetch(`http://localhost:8080${base}/projects/${id}/releases/${releaseId}/file`, { headers: { cookie: who.cookie } })
      expect([answer.status, answer.headers.get('content-type')]).toEqual([200, 'application/gzip'])
      return new Uint8Array(await answer.arrayBuffer())
    },
    async number(id, version, who = A.editor) {
      const text = textOf((await world.files(id)).files, HEAD)
      return m.save(id, [{ path: HEAD, content: text.replace(/^version: .*$/m, `version: "${version}"`) }], [], who)
    },
    async conflict(asked) {
      const answer = await asked
      expect([answer.status, answer.body.error?.code, answer.text.slice(0, 900)]).toEqual([409, 'conflict', expect.any(String)])
      return { message: answer.body.error.message, ...StudioReleaseConflict.parse(answer.body.error.details) }
    },
    async refused(asked) {
      const answer = await asked
      expect(answer.status).toBeGreaterThanOrEqual(400)
      const { code, message, details } = answer.body.error
      return { status: answer.status, code, message, details }
    },
    fresh: (who) => m.w.signIn(who.email, { prompt: 'login' }),
  }
  return world
}
