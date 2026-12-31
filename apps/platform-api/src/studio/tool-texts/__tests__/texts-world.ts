/** A project whose map has the 46 calls of a made-up shop, and a made-up model that writes their texts (TOL-3). */
import { expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { toolTextsAnswer } from '@nexgile/agent-ontology/bench'
import { draftFromOpenApi, type FromOpenApi } from '@nexgile/agent-ontology/from-openapi'
import {
  StudioMapDrafted, StudioToolTextsAnswer, StudioToolTextsCalls, StudioToolTextsStarted, StudioToolTextsTaken, type StudioFileInput, type StudioToolTextsCall, type StudioToolTextsLook, type StudioToolTextsRound,
  type StudioToolTextsSource,
} from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { assistantWorld, until, type AssistantWorld, type Reader } from '../../assistant/__tests__/assistant-world.ts'

export const SHOP_API = readFileSync(join(import.meta.dir, '../../../../../../packages/agent-ontology/src/better-texts/__tests__/shop-api.yaml'), 'utf8')
export const SHOP: StudioToolTextsSource = { kind: 'service', ref: 'shop-api.yaml' }
/** The model as `packages/agent-ontology/bench/tool-texts.ts` makes it up. */
export const WRITER: Reader = ({ instructions, text }) => toolTextsAnswer(`${instructions}\n\n# What you read\n\n${text}`)

type Answer = Awaited<ReturnType<AssistantWorld['call']>>
export interface TextsWorld extends AssistantWorld {
  /** A new project with the calls of a file in its map. */
  shop(options?: Omit<Partial<FromOpenApi>, 'files'> & { as?: Person; files?: StudioFileInput[] }): Promise<string>
  /** Puts what a file says into the map of a project. */
  takeIn(project: string, options?: Partial<FromOpenApi> & { as?: Person }): Promise<StudioMapDrafted>
  texts(who: Person, method: string, project: string, rest?: string, body?: unknown): Promise<Answer>
  look(project: string, source?: StudioToolTextsSource, who?: Person): Promise<StudioToolTextsLook>
  calls(project: string, query?: string, source?: StudioToolTextsSource): Promise<StudioToolTextsCall[]>
  callNow(project: string, id: string): Promise<StudioToolTextsCall>
  /** Starts a round and waits for its end. */
  propose(project: string, calls?: unknown, source?: StudioToolTextsSource): Promise<StudioToolTextsRound>
  roundEnds(project: string, source?: StudioToolTextsSource): Promise<StudioToolTextsRound>
  /** Takes texts over, which has to go through. */
  take(project: string, body: Record<string, unknown>, who?: Person): Promise<StudioToolTextsTaken>
  /** The reason of a 409. */
  refused(answer: Answer): string
}

export async function textsWorld(tag: string): Promise<TextsWorld> {
  const base = await assistantWorld(tag, { withoutLimits: true })
  const { app, c, A } = base
  base.reader = WRITER
  const editor = c.members.A.editor
  const root = (project: string) => `/api/v1/orgs/${A}/studio/projects/${project}/map`
  const query = ({ kind, ref }: StudioToolTextsSource, more = '') => `?kind=${kind}&ref=${encodeURIComponent(ref)}${more}`
  const ok = (answer: Answer, status = 200): unknown => {
    expect([answer.status, answer.text.slice(0, 800)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const world: TextsWorld = Object.assign(base, {
    async shop({ files = [], ...options }: NonNullable<Parameters<TextsWorld['shop']>[0]> = {}) {
      const project = await base.project(files)
      await world.takeIn(project, options)
      return project
    },
    async takeIn(project: string, { as = editor, ...options }: Parameters<TextsWorld['takeIn']>[1] = {}) {
      const drafts = await draftFromOpenApi({ text: SHOP_API, ref: SHOP.ref, connection: 'shop', readAt: '2027-01-04T08:00:00.000Z', choose: 'all', ...options })
      if (!drafts.ok) throw new Error(drafts.message)
      return StudioMapDrafted.parse(ok(await app.call(as, 'POST', `${root(project)}/drafts`, { from: 'from-openapi', entries: drafts.finds })))
    },
    texts: (who: Person, method: string, project: string, rest = '', body?: unknown) => app.call(who, method, `${root(project)}/tool-texts${rest}`, body),
    async look(project: string, source = SHOP, who = c.members.A.viewer) {
      const { look } = StudioToolTextsAnswer.parse(ok(await world.texts(who, 'GET', project, query(source))))
      return look!
    },
    async calls(project: string, more = '', source = SHOP) {
      const found: StudioToolTextsCall[] = []
      for (;;) {
        const { calls, total } = StudioToolTextsCalls.parse(ok(await world.texts(c.members.A.viewer, 'GET', project, `/calls${query(source, `${more}&from=${found.length}`)}`)))
        found.push(...calls)
        if (found.length >= total || calls.length === 0) return found
      }
    },
    callNow: async (project: string, id: string) => (await world.calls(project)).find((call) => call.id === id)!,
    async propose(project: string, calls: unknown = 'weak', source = SHOP) {
      StudioToolTextsStarted.parse(ok(await world.texts(editor, 'POST', project, '/rounds', { source, calls }), 201))
      return world.roundEnds(project, source)
    },
    async roundEnds(project: string, source = SHOP) {
      const look = await until('the round', () => world.look(project, source), ({ round }) => round?.state === 'ended')
      expect(base.broken).toEqual([])
      return look.round!
    },
    take: async (project: string, body: Record<string, unknown>, who = editor) => StudioToolTextsTaken.parse(ok(await world.texts(who, 'POST', project, '/take', { source: SHOP, ...body }))),
    refused(answer: Answer) {
      const { error } = answer.body as { error: { code: string; details: { reason: string } } }
      expect([answer.status, error.code]).toEqual([409, 'conflict'])
      return error.details.reason
    },
  })
  return world
}
