/** A project with tables and numbers (`SALES`), an agent in it, and a made-up Runtime that answers a message with rows, for the tests about right answers (DAT-6). */
import { expect } from 'bun:test'
import { STUDIO_ANSWER_ROUTES, STUDIO_TRIES_ROUTES, StudioRuntimeMade, type StudioMarkAnswer, type StudioTry } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, madeUpResult, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { mapWorld, SALES, type MapWorld } from '../../ontology/__tests__/map-world.ts'

const AREA = { ...TEST_AREA, chat: true, files: true, models: ['main', 'small', 'large'].map((role) => ({ role, model: `${role}-1` })) }
export const BY_REGION = "SELECT region, turnover FROM order WHERE during('last month') GROUP BY region"

export interface Asked { query: string; numbers?: string[]; tables?: string[]; example?: string; state?: 'done' | 'failed'; key?: string; tool?: string; bare?: true }
export interface Talk { chat: string; id: string; group: string }

/** What the Runtime tells of one question about tables. */
const told = ({ query, numbers = ['turnover'], tables = ['order'], example, state = 'done', key = 'read-1', tool = 'warehouse.ask', bare }: Asked) => ({
  key, kind: 'read', id: tool, input: { value: { query } }, state, output: { value: { columns: ['region', 'turnover'], rows: [['DE', '4100.50']] } }, problem: null,
  ...(!bare && { query: { system: 'postgres', sql: 'select ctry_cd', values: [], tables, numbers, ...(example !== undefined && { example }), today: '2026-12-25', most: { rows: 1000, bytes: null }, ms: 12, readBytes: null, statedBytes: null } }),
})

export interface AnswerWorld extends MapWorld {
  A: string
  editor: Person
  program: MadeUpRuntime
  flag(on: boolean): Promise<void>
  /** A message of somebody, and the answer of the agent out of these questions about tables. */
  talk(project: string, text: string, asked: readonly Asked[], more?: { after?: string; who?: Person; isOpen?: true }): Promise<Talk>
  api(project: string, rest: string, orgId?: string): string
  /** What somebody says about an answer, as the server answers it. */
  say(project: string, tryId: string, body: Partial<StudioMarkAnswer>, who?: Person): ReturnType<MapWorld['w']['call']>
  marked(project: string, tryId: string, body: Partial<StudioMarkAnswer>, who?: Person): Promise<ReturnType<(typeof STUDIO_ANSWER_ROUTES)['studio.answers.mark']['response']['parse']>>
  close(): Promise<void>
}

export async function answerWorld(tag: string): Promise<AnswerWorld> {
  const m = await mapWorld(tag)
  const { w, c } = m
  const A = c.orgA.id
  const editor = c.members.A.editor
  const switched = async (key: string, on: boolean) => {
    await w.t.admin`delete from feature_flags where key = ${key}`
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
    await w.deps.flags.refresh()
  }
  await switched('studio.gaps.cht', true)
  await switched('studio.gaps.dat', true)
  const { pairing } = StudioRuntimeMade.parse((await w.call(c.members.A.admin, 'POST', `/api/v1/orgs/${A}/studio/runtimes`, { name: 'Plant' })).body)
  const program = new MadeUpRuntime(w, w.clock)
  program.link = 11
  program.areas = [REAL_AREA, AREA]
  expect((await program.pair(pairing.code, {}, '10.9.1.1')).status).toBe(200)
  await program.news()

  const api = (project: string, rest: string, orgId = A) => `/api/v1/orgs/${orgId}/studio/projects/${project}${rest}`
  const world: AnswerWorld = {
    ...m, A, editor, program, api,
    project: (files = SALES) => m.project([...files, { path: 'agents/desk.yaml', content: 'id: desk\n' }]),
    flag: (on) => switched('studio.gaps.dat', on),
    async talk(project, text, asked, { after, who = editor, isOpen } = {}) {
      // a person may start 30 in a minute
      w.clock.now += 3_000
      const body = { runtimeId: program.id, area: AREA.id, version: 1, start: { kind: 'agent', id: 'desk' }, models: [null], chat: { text, ...(after ? { after } : { as: { roles: ['finance-lead'] } }) } }
      const res = await w.call(who, 'POST', api(project, '/tries'), body)
      expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
      const [made] = STUDIO_TRIES_ROUTES['studio.tries.start'].response.parse(res.body).tries as [StudioTry]
      await program.news()
      const step = { key: 'answer', kind: 'agent', tools: asked.map(told), talk: { text: 'Here it is.', by: 'agent', sources: [], firstWordMs: 12, waitedMs: 0 } }
      expect((await program.progress(made.id, { steps: [step] as never })).status).toBe(200)
      if (!isOpen) expect((await program.answer(made.id, { result: madeUpResult({ output: null }) })).status).toBe(200)
      return { chat: made.chat!.id, id: made.id, group: made.group }
    },
    say: (project, tryId, body, who = editor) => w.call(who, 'PUT', api(project, `/tries/${tryId}/mark`), { step: 'answer', read: 'read-1', ...body }),
    async marked(project, tryId, body, who) {
      const res = await world.say(project, tryId, body, who)
      expect([res.status, res.status === 200 ? '' : res.text]).toEqual([200, ''])
      return STUDIO_ANSWER_ROUTES['studio.answers.mark'].response.parse(res.body)
    },
    async close() {
      await w.deps.studioLink.close()
      await w.close()
    },
  }
  return world
}
