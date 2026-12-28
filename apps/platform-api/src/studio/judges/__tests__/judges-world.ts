/** The library of judges for its tests (QUA-1): the package of answers about returns, and short ways to its routes. */
import { expect } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import {
  StudioJudge, StudioJudgeAnswers, StudioJudgeAnswerText, StudioJudgeList, StudioJudgeMeasurement, StudioPackage, StudioProject, StudioProjectJudges, StudioSaved,
  type StudioFileInput, type StudioJudgeAnswerNew, type StudioJudgeInfo, type StudioJudgeTake, type StudioProjectJudge,
} from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { mapWorld, type MapWorld } from '../../ontology/__tests__/map-world.ts'
import { MadeUpRuntime, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'

const LETTERS = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/judges')
/** One agent that writes letters, nine judges of its own and one test that names most of them. */
export const letters = (): StudioFileInput[] =>
  (readdirSync(LETTERS, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name)))
    .map((path) => ({ path: path.slice(LETTERS.length + 1).replaceAll('\\', '/'), content: readFileSync(path, 'utf8') }))

/** What a letter has to say, on three points. */
export const COMPLETE = {
  title: 'Refund letter is complete', description: 'What a letter about a refund always has to say.', question: 'Does the letter say how much money comes back, by when, and what the customer has to do next?',
  scale: { points: ['It says how much money comes back.', 'It says by when the money comes back.', 'It says what the customer has to do next.'] }, good_from: 2,
}
export const POLITE = { title: 'The letter is polite', question: 'Is the letter polite?', scale: 'yes_no' }

export type JudgeOrder = Extract<StudioLinkOrder, { do: 'judge' }>
export interface JudgesWorld {
  m: MapWorld
  A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
  call(who: Person, method: string, rest: string, body?: object, org?: string): Promise<Answer>
  /** One that has to go through. */
  ok(who: Person, method: string, rest: string, body?: object, status?: number): Promise<any>
  /** One that has to be refused, and with which code. The answer says why. */
  refused(who: Person, method: string, rest: string, body: object | undefined, status: number, code: string): Promise<any>
  judge(file?: object, more?: object, who?: Person): Promise<StudioJudge>
  write(id: string, file: object, base: number, who?: Person): Promise<StudioJudge>
  get(id: string): Promise<StudioJudge>
  inList(id: string): Promise<StudioJudgeInfo>
  add(id: string, answers: StudioJudgeAnswerNew[], who?: Person): Promise<StudioJudgeAnswers>
  answers(id: string): Promise<StudioJudgeAnswers>
  mark(id: string, answer: string, mark: number | null, more?: object, who?: Person): Promise<StudioJudgeAnswerText>
  project(files?: StudioFileInput[]): Promise<string>
  files(id: string): Promise<{ version: number; files: Map<string, string> }>
  ofProject(id: string): Promise<StudioProjectJudges>
  inProject(id: string, name: string): Promise<StudioProjectJudge | undefined>
  use(id: string, input: Partial<StudioJudgeTake> & { name: string }, who?: Person): Promise<StudioSaved>
  runtime(name: string, over?: { takes?: string[]; link?: number; areas?: object[] }): Promise<MadeUpRuntime>
  /** The order that this Runtime takes now. */
  taken(from: MadeUpRuntime): Promise<JudgeOrder>
  measure(project: string, judge: string, from: MadeUpRuntime, more?: object): Promise<StudioJudgeMeasurement>
}

export async function judgesWorld(tag: string): Promise<JudgesWorld> {
  const m = await mapWorld(tag)
  const { A } = m.c.members
  const base = (org = m.c.orgA.id) => `/api/v1/orgs/${org}/studio`
  const j: JudgesWorld = {
    m, A,
    call: (who, method, rest, body, org) => m.w.call(who, method, `${base(org)}${rest}`, body),
    async ok(who, method, rest, body, status = 200) {
      const answer = await j.call(who, method, rest, body)
      expect([method, rest, answer.status, answer.text.slice(0, 600)]).toEqual([method, rest, status, expect.any(String)])
      return answer.body
    },
    async refused(who, method, rest, body, status, code) {
      const answer = await j.call(who, method, rest, body)
      expect([answer.status, answer.body?.error?.code, answer.text.slice(0, 600)]).toEqual([status, code, expect.any(String)])
      return answer.body.error
    },
    judge: async (file = COMPLETE, more = {}, who = A.editor) => StudioJudge.parse(await j.ok(who, 'POST', '/judges', { file, ...more }, 201)),
    write: async (id, file, version, who = A.editor) => StudioJudge.parse(await j.ok(who, 'POST', `/judges/${id}/versions`, { base: version, file })),
    get: async (id) => StudioJudge.parse(await j.ok(A.viewer, 'GET', `/judges/${id}`)),
    inList: async (id) => StudioJudgeList.parse(await j.ok(A.viewer, 'GET', '/judges')).judges.find((one) => one.id === id)!,
    add: async (id, answers, who = A.editor) => StudioJudgeAnswers.parse(await j.ok(who, 'POST', `/judges/${id}/answers`, { answers }, 201)),
    answers: async (id) => StudioJudgeAnswers.parse(await j.ok(A.viewer, 'GET', `/judges/${id}/answers`)),
    async mark(id, answer, mark, more = {}, who = A.editor) {
      const { answer: now } = StudioJudgeAnswerText.parse(await j.ok(who, 'GET', `/judges/${id}/answers/${answer}`))
      const { judge } = await j.get(id)
      return StudioJudgeAnswerText.parse(await j.ok(who, 'PATCH', `/judges/${id}/answers/${answer}`, { mark, was: now.mark, version: judge.version, ...more }))
    },
    project: (files = letters()) => m.project(files),
    async files(id) {
      const { version } = StudioProject.parse(await j.ok(A.viewer, 'GET', `/projects/${id}`))
      const { files } = StudioPackage.parse(await j.ok(A.viewer, 'GET', `/projects/${id}/versions/${version}/package`))
      return { version, files: new Map(files.map(({ path, content }) => [path, content])) }
    },
    ofProject: async (id) => StudioProjectJudges.parse(await j.ok(A.viewer, 'GET', `/projects/${id}/judges`)),
    inProject: async (id, name) => (await j.ofProject(id)).judges.find((one) => one.name === name),
    use: async (id, input, who = A.editor) => StudioSaved.parse(await j.ok(who, 'POST', `/projects/${id}/judges/use`, { on: true, base: (await j.files(id)).version, ...input })),
    async runtime(name, { takes = ['releases', 'tests'], link = 2, areas } = {}) {
      const made = await j.ok(A.owner, 'POST', '/runtimes', { name }, 201)
      const program = new MadeUpRuntime(m.w, m.w.clock)
      program.takes = takes
      program.link = link
      if (areas) program.areas = areas
      expect((await program.pair(made.pairing.code)).status).toBe(200)
      await program.news()
      return program
    },
    async taken(from) {
      const { orders } = await from.news()
      expect(orders).toHaveLength(1)
      return orders[0] as JudgeOrder
    },
    measure: async (project, judge, from, more = {}) =>
      StudioJudgeMeasurement.parse(await j.ok(A.editor, 'POST', `/projects/${project}/judges/${judge}/measure`, { version: (await j.get(judge)).judge.version, runtimeId: from.id, area: TEST_AREA.id, ...more }, 201)),
  }
  return j
}
