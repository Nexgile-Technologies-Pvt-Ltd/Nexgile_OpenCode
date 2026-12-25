/** Projects of Studio with settled cases, on the two organisations of the tests of the map (EVL-4). */
import { expect } from 'bun:test'
import {
  StudioPastKept, StudioPastLooked, StudioProject, StudioTestCase, StudioTestCases, StudioTestFiles, StudioTests, StudioTestSet, type StudioCaseDecide, type StudioFileInput, type StudioTested,
} from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { mapWorld, REFUND, type MapWorld } from '../../ontology/__tests__/map-world.ts'

export const RULE: StudioTested = { kind: 'rule', id: 'refund-allowed' }
export const RULE_FILE = 'ontology/rules/refund-allowed.yaml'
export const base64 = (text: string | Uint8Array): string => Buffer.from(text).toString('base64')

const HEAD = 'Betrag;Status;Genehmigt;Datum;Kunde\n'
/** What the people of the shop decided, as their spreadsheet writes it down. */
export const FILE = `${HEAD}1.200,00;bezahlt;ja;15.02.2027;Maja Lindqvist\n6.000,00;bezahlt;ja;16.02.2027;Tomás Reyes\n10,00;offen;nein;17.02.2027;Maja Lindqvist\n`
export const lines = (text: string): string => HEAD + text
export const READING = {
  input: { amount: { column: 'Betrag' }, status: { column: 'Status', words: { bezahlt: 'paid', offen: 'open' } } },
  decision: { allowed: { column: 'Genehmigt' } },
  day: 'Datum',
  writing: { decimal: ',', days: 'dmy' },
  personal: { Kunde: 'name' },
}

export interface TestsWorld {
  m: MapWorld
  call(who: Person, method: string, id: string, rest?: string, body?: unknown): Promise<Answer>
  /** A project with the refund example, and one set of cases for its rule. */
  project(files?: StudioFileInput[]): Promise<{ id: string; set: StudioTestSet }>
  createSet(id: string, body?: Record<string, unknown>, who?: Person): Promise<StudioTestSet>
  page(id: string, who?: Person): Promise<StudioTests>
  look(id: string, set: string, file?: string | Uint8Array, reading?: unknown, who?: Person): Promise<StudioPastLooked>
  /** Looks at the file and keeps what it gives. */
  keep(id: string, set: string, file?: string | Uint8Array, reading?: unknown, more?: Record<string, unknown>, who?: Person): Promise<StudioPastKept>
  cases(id: string, set: string, query?: string, who?: Person): Promise<StudioTestCases>
  decide(id: string, set: string, one: Pick<StudioTestCase, 'id' | 'revision'>, body: Omit<StudioCaseDecide, 'revision'>, who?: Person): Promise<StudioTestCase>
  files(id: string, part?: 'open' | 'locked', who?: Person): Promise<StudioTestFiles>
  /** What a call is refused with. */
  refused(answer: Promise<Answer>): Promise<{ status: number; code: string; message: string; details: Record<string, unknown> | undefined }>
  versionOf(id: string): Promise<number>
}

export async function testsWorld(tag: string): Promise<TestsWorld> {
  const m = await mapWorld(tag)
  const { A } = m.c.members
  const call: TestsWorld['call'] = (who, method, id, rest = '', body) => m.w.call(who, method, `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${id}/tests${rest}`, body)
  const ok = async (asked: Promise<Answer>, status = 200): Promise<unknown> => {
    const answer = await asked
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const world: TestsWorld = {
    m, call,
    async project(files = REFUND) {
      const id = await m.project(files)
      return { id, set: await world.createSet(id) }
    },
    createSet: async (id, body = {}, who = A.admin) => StudioTestSet.parse(await ok(call(who, 'POST', id, '/sets', { title: 'Refunds of last year', tests: RULE, ...body }), 201)),
    page: async (id, who = A.admin) => StudioTests.parse(await ok(call(who, 'GET', id))),
    look: async (id, set, file = FILE, reading: unknown = READING, who = A.editor) => StudioPastLooked.parse(await ok(call(who, 'POST', id, `/sets/${set}/past/look`, { content: base64(file), ...(reading !== null && { reading }) }))),
    async keep(id, set, file = FILE, reading = READING, more = {}, who = A.editor) {
      const looked = await world.look(id, set, file, reading, who)
      expect(looked.problems).toEqual([])
      return StudioPastKept.parse(await ok(call(who, 'POST', id, `/sets/${set}/past`, { content: base64(file), reading, seen: looked.read!.seen, ...more })))
    },
    cases: async (id, set, query = '', who = A.admin) => StudioTestCases.parse(await ok(call(who, 'GET', id, `/sets/${set}/cases${query}`))),
    decide: async (id, set, one, body, who = A.admin) => StudioTestCase.parse(await ok(call(who, 'POST', id, `/sets/${set}/cases/${one.id}`, { revision: one.revision, ...body }))),
    files: async (id, part = 'open', who = A.admin) => StudioTestFiles.parse(await ok(call(who, 'GET', id, `/files?part=${part}`))),
    async refused(asked) {
      const answer = await asked
      expect(answer.status).toBeGreaterThanOrEqual(400)
      const { code, message, details } = answer.body.error
      return { status: answer.status, code, message, details }
    },
    versionOf: async (id) => StudioProject.parse(await ok(m.w.call(A.viewer, 'GET', `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${id}`))).version,
  }
  return world
}
