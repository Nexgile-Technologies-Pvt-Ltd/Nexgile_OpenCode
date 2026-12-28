/** The content rules of an organisation for their tests (SAF-1): short ways to each step, on the organisations of the tests of releases. */
import { expect } from 'bun:test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import {
  StudioContentRulesConflict, StudioContentRulesPage, StudioRuleExample, StudioRuleExampleRuns, StudioRuleExamples, StudioRuleTried, StudioRuntimeMade, type StudioContentRulesAt, type StudioContentRulesRuntime,
  type StudioRuleExampleRun, type StudioRuleExampleText, type StudioRuleTry, type StudioWhichRules,
} from '@nexgile/platform-client'
import { addMember, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { releasesWorld, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'

/** What a Runtime says of the rules of Studio in each of its questions. */
export interface SaysOfRules {
  holds: { number: number; digest: string } | null
  heard: string | null
  takes: boolean | null
  problem: string | null
  notHeld: Array<{ what: string; why: string; area?: string }>
}
export const NOTHING_YET: SaysOfRules = { holds: null, heard: null, takes: true, problem: null, notHeld: [] }

export interface RulesWorld {
  r: ReleasesWorld
  /** The four roles of A, and `bea`, a second Admin. */
  A: Record<'owner' | 'admin' | 'editor' | 'viewer' | 'bea', Person>
  call(who: Person | null, method: string, rest?: string, body?: unknown, org?: string): Promise<Answer>
  page(who?: Person): Promise<StudioContentRulesPage>
  /** The draft and the change of it that is there now. `revision`: one that somebody saw before. */
  draft(revision?: number): Promise<{ id: string; revision: number }>
  /** Saves these rules as the draft, whatever is there now. */
  save(rules: OrganizationRules, who?: Person): Promise<StudioContentRulesPage>
  /** A step of the draft as it is now. */
  step(who: Person, step: string, body?: object): Promise<StudioContentRulesPage>
  /** A 409 of a step, with its reason. */
  conflict(asked: Promise<Answer>): Promise<StudioContentRulesConflict & { message: string }>
  refused(asked: Promise<Answer>): Promise<[status: number, code: string, reason: unknown]>
  /** The Admin writes these rules and asks, and the Owner approves them. */
  signed(rules: OrganizationRules): Promise<StudioContentRulesAt>
  /** Nobody has written anything, and no Runtime is there. */
  empty(): Promise<void>
  runtime(name: string, org?: { id: string; who: Person }): Promise<MadeUpRuntime>
  /** How it stands with this Runtime on the page. */
  reach(runtime: MadeUpRuntime): Promise<StudioContentRulesRuntime | undefined>
  file(number: number, who?: Person): Promise<Uint8Array>
  /** What becomes of a text (SAF-2). */
  tried(text: string, over?: Partial<StudioRuleTry>, who?: Person): Promise<StudioRuleTried>
  /** An example that must stay right, added by the Admin. */
  example(example: Partial<StudioRuleExampleText> & { text: string }, who?: Person): Promise<StudioRuleExample>
  examples(who?: Person): Promise<StudioRuleExamples>
  /** All of them, run as a page does it. `answers`: in how many parts they came. */
  run(rules?: StudioWhichRules, who?: Person): Promise<{ results: StudioRuleExampleRun[]; answers: number; of: number }>
}

const seen = ({ version: { id, revision } }: StudioContentRulesAt) => ({ id, revision })

export async function rulesWorld(tag: string): Promise<RulesWorld> {
  const r = await releasesWorld(tag)
  const { w, c } = r.m
  const bea = await w.signIn(`bea-${tag}-${Date.now().toString(36)}@a.test`)
  await addMember(w, c.orgA.id, bea, 'admin')
  const A = { ...c.members.A, bea }
  const base = (org = c.orgA.id) => `/api/v1/orgs/${org}/studio`
  const ok = async (asked: Promise<Answer>, status = 200): Promise<unknown> => {
    const answer = await asked
    expect([answer.status, answer.text.slice(0, 900)]).toEqual([status, expect.any(String)])
    return answer.body
  }
  const pageIn = async (asked: Promise<Answer>) => {
    const answer = await asked
    expect([answer.status, answer.text.slice(0, 900)]).toEqual([200, expect.any(String)])
    return StudioContentRulesPage.parse(answer.body)
  }
  const s: RulesWorld = {
    r, A,
    call: (who, method, rest = '', body, org) => w.call(who, method, `${base(org)}/content-rules${rest}`, body),
    page: (who = A.owner) => pageIn(s.call(who, 'GET')),
    draft: async (revision) => ({ ...seen((await s.page()).draft!), ...(revision && { revision }) }),
    async save(rules, who = A.admin) {
      const { draft, newest } = await s.page(who)
      return pageIn(s.call(who, 'PUT', '/draft', { draft: draft && seen(draft), newest: newest?.version.number ?? null, rules }))
    },
    async step(who, step, body = {}) {
      const { draft } = await s.page(who)
      return pageIn(s.call(who, 'POST', `/draft/${step}`, { ...(draft && seen(draft)), ...(['ask', 'approve', 'refuse'].includes(step) && { words: `Why somebody presses ${step}.` }), ...body }))
    },
    async conflict(asked) {
      const answer = await asked
      expect([answer.status, answer.body?.error?.code, answer.text.slice(0, 900)]).toEqual([409, 'conflict', expect.any(String)])
      return { message: answer.body.error.message, ...StudioContentRulesConflict.parse(answer.body.error.details) }
    },
    async refused(asked) {
      const { status, body } = await asked
      return [status, body?.error?.code, body?.error?.details?.reason ?? body?.error?.details?.limit ?? null]
    },
    async signed(rules) {
      await s.save(rules)
      await s.step(A.admin, 'ask')
      const { draft, newest } = await s.step(await r.fresh(A.owner), 'approve')
      expect(draft).toBeNull()
      return newest!
    },
    async empty() {
      await w.t.admin`delete from studio_content_rules`
      await w.t.admin`delete from studio_rule_examples`
      await w.t.admin`delete from studio_runtimes`
      await w.t.admin`delete from email_outbox`
      await w.t.admin`delete from notifications`
      // a person may change 60 things in a minute
      w.clock.now += 61_000
    },
    async runtime(name, { id, who } = { id: c.orgA.id, who: A.owner }) {
      const made = await w.call(who, 'POST', `${base(id)}/runtimes`, { name })
      expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
      const program = new MadeUpRuntime(w, w.clock)
      expect((await program.pair(StudioRuntimeMade.parse(made.body).pairing.code, {}, `10.1.0.${Math.floor(Math.random() * 250)}`)).status).toBe(200)
      return program
    },
    reach: async (runtime) => (await s.page()).runtimes.find(({ id }) => id === runtime.id),
    async file(number, who = A.owner) {
      const answer = await w.fetch(`http://localhost:8080${base()}/content-rules/versions/${number}/file`, { headers: { cookie: who.cookie } })
      expect([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control')]).toEqual([200, 'application/json', 'private, no-store'])
      return new Uint8Array(await answer.arrayBuffer())
    },
    async tried(text, over = {}, who = A.viewer) {
      return StudioRuleTried.parse(await ok(s.call(who, 'POST', '/try', { rules: 'newest', place: 'input', projectId: null, text, ...over })))
    },
    async example(example, who = A.admin) {
      return StudioRuleExample.parse(await ok(s.call(who, 'POST', '/examples', { place: 'input', then: 'pass', waits: false, hidden: [], note: '', ...example }), 201))
    },
    examples: async (who = A.admin) => StudioRuleExamples.parse(await ok(s.call(who, 'GET', '/examples'))),
    async run(rules = 'newest', who = A.admin) {
      const [results, all] = [[] as StudioRuleExampleRun[], { answers: 0, of: 0 }]
      for (let after: string | null = null; ; ) {
        const part = StudioRuleExampleRuns.parse(await ok(s.call(who, 'POST', '/examples/run', { rules, after })))
        results.push(...part.results)
        all.answers += 1
        all.of = part.of
        if (part.next === null) return { results, ...all }
        after = part.next
      }
    },
  }
  return s
}
