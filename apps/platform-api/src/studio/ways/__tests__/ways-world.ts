/** What the tests of the ways share: a project with releases and tests, the calls about its way, and what they must answer. */
import { expect } from 'bun:test'
import { StudioProjectWay, StudioStepSettings, StudioStepValues, StudioWay, StudioWays, type StudioWayWrite } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { promotionsWorld } from '../../promotions/__tests__/promotions-world.ts'
import { releasesWorld, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'

type Step = StudioWayWrite['steps'][number]
const NOTHING = { tests: false, second: false, people: [], title: null, judge: null }
export const step = (name: string, branch: Step['branch'], { needs = {}, ...more }: { needs?: Partial<Step['needs']>; places?: Step['places']; id?: string } = {}): Step => ({ id: null, name, branch, needs: { ...NOTHING, ...needs }, places: [], ...more })
export const named = (name: string): Step['branch'] => ({ kind: 'named', name })
/** Development, Test and Live, as most companies have them. */
export const three = (test: Partial<Step['needs']> = {}, live: Partial<Step['needs']> = {}): Step[] => [step('Development', { kind: 'others' }), step('Test', named('test'), { needs: test }), step('Live', { kind: 'main' }, { needs: live })]

export async function waysWorld(tag: string) {
  const r: ReleasesWorld = await releasesWorld(tag)
  const { A, B } = r.m.c.members
  const call = (who: Person | null, method: string, path: string, body?: unknown, org = r.m.c.orgA.id): Promise<Answer> => r.m.w.call(who, method, `/api/v1/orgs/${org}/studio${path}`, body)
  const good = async (asked: Promise<Answer>, status = 200): Promise<any> => {
    const answer = await asked
    expect([answer.status, answer.text.slice(0, 700)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const p = promotionsWorld({ call: (who, method, path, body) => call(who, method, path, body) }, A.editor)
  let count = 0
  const world = {
    r, A, B, p, call, good,
    list: async (who = A.viewer): Promise<StudioWays> => StudioWays.parse(await good(call(who, 'GET', '/ways'))),
    make: async (steps: Step[], isDefault = false, who = A.owner, name = `Way ${++count}`): Promise<StudioWay> => StudioWay.parse(await good(call(who, 'POST', '/ways', { name, isDefault, steps }), 201)),
    /** The steps of a way as they are written again. */
    again: (way: StudioWay): Step[] => way.steps.map(({ needs: { gone: _, people, ...needs }, places, ...one }) => ({ ...one, needs: { ...needs, people: people.map(({ id }) => id) }, places: places.map(({ runtimeId, area }) => ({ runtimeId, area })) })),
    put: (way: StudioWay, to: Partial<StudioWayWrite>, who = A.owner, version = way.version): Promise<Answer> => call(who, 'PUT', `/ways/${way.id}?version=${version}`, { name: way.name, isDefault: way.isDefault, steps: world.again(way), ...to }),
    of: async (id: string, who = A.viewer): Promise<StudioProjectWay> => StudioProjectWay.parse(await good(call(who, 'GET', `/projects/${id}/way`))),
    choose: async (id: string, to: { choice: 'default' | 'none' } | { choice: 'own'; wayId: string }, who = A.owner): Promise<StudioProjectWay> => StudioProjectWay.parse(await good(call(who, 'PUT', `/projects/${id}/way`, to))),
    /** A project that goes this way, with the branch `test` and one of the editor. */
    async project(steps: Step[], files?: Parameters<ReleasesWorld['approved']>[0]) {
      const main = await r.m.project(files)
      const way = await world.make(steps)
      await world.choose(main, { choice: 'own', wayId: way.id })
      const test = await p.branch(main, 'test', A.admin)
      return { main, way, test, form: await p.branch(main, 'new-form', A.editor, { from: test }) }
    },
    values: async (id: string, who = A.viewer): Promise<StudioStepValues> => StudioStepValues.parse(await good(call(who, 'GET', `/projects/${id}/way/values`))),
    settings: async (id: string, search = '', who = A.viewer): Promise<StudioStepSettings> => StudioStepSettings.parse(await good(call(who, 'GET', `/projects/${id}/way/settings?search=${encodeURIComponent(search)}`))),
    addValue: async (id: string, file: string, path: string[], who = A.editor): Promise<StudioStepValues> => StudioStepValues.parse(await good(call(who, 'POST', `/projects/${id}/way/values`, { file, path }))),
    putValue: (id: string, valueId: string, branch: string, version: number, value: unknown, who = A.admin): Promise<Answer> => call(who, 'PUT', `/projects/${id}/way/values/${valueId}`, { branch, version, value }),
    recorded: async (action: string, target?: string): Promise<Array<[string, Record<string, unknown>]>> =>
      (await r.m.w.t.admin`select actor_id, target_id, details from audit_events where org_id = ${r.m.c.orgA.id} and action = ${action} order by id`).filter((row: any) => !target || row.target_id === target).map(({ actor_id, details }: any) => [actor_id, details]),
  }
  return world
}
export type WaysWorld = Awaited<ReturnType<typeof waysWorld>>
