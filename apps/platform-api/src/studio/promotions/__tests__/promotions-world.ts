/** What the tests of bringing one branch into another share: the calls, and what they must answer. */
import { expect } from 'bun:test'
import { StudioBranch, StudioBranches, StudioPromotion, StudioPromotionAtHost, StudioPromotionDetails, StudioPromotionList, StudioPromotionLook, StudioProject, StudioSaved, type StudioFileInput, type StudioPromotionConflict, type StudioPromotionDecision, type StudioPromotionSide } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import type { AccessWorld } from '../../access/__tests__/access-world.ts'

export type Body = Record<string, unknown>

/** What a person says about each of these places. */
export const decide = (conflicts: readonly StudioPromotionConflict[], take: StudioPromotionSide | ((one: StudioPromotionConflict, at: number) => StudioPromotionSide)): StudioPromotionDecision[] =>
  conflicts.map((one, at) => ({ file: one.file, path: one.path, what: one.what, ...(one.nth !== undefined && { nth: one.nth }), seen: one.seen, take: typeof take === 'function' ? take(one, at) : take }))

export const refused = (answer: Answer, status: number, code: string): Record<string, any> => {
  expect([answer.status, answer.body?.error?.code, answer.text.slice(0, 300)]).toEqual([status, code, expect.any(String)])
  return answer.body.error.details ?? {}
}

export function promotionsWorld(s: Pick<AccessWorld, 'call'>, eddie: Person) {
  const good = (answer: Answer, status = 200): any => {
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const at = (id: string, rest = '') => `/projects/${id}/promotions${rest}`
  const project = async (id: string, who = eddie): Promise<StudioProject> => StudioProject.parse(good(await s.call(who, 'GET', `/projects/${id}`)))
  const newest = async (id: string, who = eddie): Promise<number> => (await project(id, who)).version
  const world = {
    project, newest,
    branch: async (id: string, name: string, who = eddie, body: Body = {}): Promise<string> => StudioBranch.parse(good(await s.call(who, 'POST', `/projects/${id}/branches`, { name, ...body }), 201)).id,
    branches: async (id: string, who = eddie): Promise<StudioBranches> => StudioBranches.parse(good(await s.call(who, 'GET', `/projects/${id}/branches`))),
    protect: async (id: string, branchId: string, who: Person, to = true): Promise<void> => {
      const { branches } = await world.branches(id, who)
      const { protected: was, mayRelease } = branches.find((one) => one.id === branchId)!
      good(await s.call(who, 'PUT', `/projects/${id}/branches/${branchId}/rules`, { protected: to, mayRelease, was: { protected: was, mayRelease } }))
    },
    save: async (id: string, files: StudioFileInput[], who = eddie, deleted: string[] = []): Promise<number> => StudioSaved.parse(good(await s.call(who, 'POST', `/projects/${id}/versions`, { base: await newest(id, who), files, deleted }))).version.version,
    files: async (id: string, who = eddie, version?: number): Promise<Record<string, string>> => {
      const { files } = good(await s.call(who, 'GET', `/projects/${id}/versions/${version ?? (await newest(id, who))}/package`))
      return Object.fromEntries(files.map(({ path, content }: StudioFileInput) => [path, content]))
    },
    look: async (from: string, into: string, who = eddie, body: Body = {}): Promise<StudioPromotionLook> => StudioPromotionLook.parse(good(await s.call(who, 'POST', at(from, '/look'), { into, ...body }))),
    ask: async (from: string, into: string, who = eddie, body: Body = {}): Promise<Answer> => s.call(who, 'POST', at(from), { into, way: 'direct', version: await newest(from, who), target: await newest(into, who), ...body }),
    bring: async (from: string, into: string, who = eddie, body: Body = {}): Promise<StudioPromotion> => StudioPromotion.parse(good(await world.ask(from, into, who, body), 201)),
    /** Brings it, and says the same for each place that both changed. */
    bringWith: async (from: string, into: string, take: Parameters<typeof decide>[1], who = eddie): Promise<StudioPromotion> => {
      const { conflicts } = await world.look(from, into, who)
      return world.bring(from, into, who, { decisions: decide(conflicts, take) })
    },
    get: async (id: string, promotionId: string, who = eddie): Promise<StudioPromotionDetails> => StudioPromotionDetails.parse(good(await s.call(who, 'GET', at(id, `/${promotionId}`)))),
    atHost: async (id: string, promotionId: string, who = eddie): Promise<StudioPromotionAtHost> => StudioPromotionAtHost.parse(good(await s.call(who, 'GET', at(id, `/${promotionId}/request`)))),
    list: async (id: string, query = '', who = eddie): Promise<StudioPromotionList> => StudioPromotionList.parse(good(await s.call(who, 'GET', at(id, query)))),
    step: (id: string, promotionId: string, what: 'answer' | 'merge' | 'renew' | 'withdraw' | 'undo', who = eddie, body?: Body): Promise<Answer> => s.call(who, 'POST', at(id, `/${promotionId}/${what}`), body),
    undo: async (promotion: StudioPromotion, who = eddie, body: Body = {}): Promise<StudioPromotion> => {
      const into = promotion.target.id!
      return StudioPromotion.parse(good(await world.step(into, promotion.id, 'undo', who, { target: await newest(into, who), ...body })))
    },
  }
  return world
}
