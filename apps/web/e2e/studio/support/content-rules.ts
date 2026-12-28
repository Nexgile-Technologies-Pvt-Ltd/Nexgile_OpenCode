/** The content rules of an organisation (SAF-1) on the local stack: short ways to a version, and a made-up Runtime that takes one. */
import type { APIRequestContext, Page } from '@playwright/test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import type { StudioContentRulesAt, StudioContentRulesPage } from '@nexgile/platform-client'
import { MadeUpRuntime } from '../../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expect } from '../../support/fixtures.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import { ADMIN, as } from './releases.ts'
import type { StudioOrg } from './studio.ts'

export const rulesPath = (org: StudioOrg, query = ''): string => `/o/${org.slug}/studio/content-rules${query}`
const at = (org: StudioOrg) => ({ params: { orgId: org.id } })
const seen = (of: StudioContentRulesAt | null) => of && { id: of.version.id, revision: of.version.revision }

export const rulesNow = (request: APIRequestContext, org: StudioOrg): Promise<StudioContentRulesPage> => platformClient(request).call('studio.contentRules.page', at(org))
/** Writes these rules into the draft, whatever stands there now. */
export async function writeRules(request: APIRequestContext, org: StudioOrg, rules: OrganizationRules): Promise<StudioContentRulesPage> {
  const { draft, newest } = await rulesNow(request, org)
  return platformClient(request).call('studio.contentRules.save', { ...at(org), body: { draft: seen(draft), newest: newest?.version.number ?? null, rules } })
}
export const askForRules = async (request: APIRequestContext, org: StudioOrg, words = 'The works council asked for it.'): Promise<StudioContentRulesPage> =>
  platformClient(request).call('studio.contentRules.ask', { ...at(org), body: { ...seen((await rulesNow(request, org)).draft)!, words } })
export const approveRules = async (request: APIRequestContext, org: StudioOrg, words = 'Read, and right.'): Promise<StudioContentRulesPage> =>
  platformClient(request).call('studio.contentRules.approve', { ...at(org), body: { ...seen((await rulesNow(request, org)).draft)!, words } })

/** The Admin writes each of these versions, and the owner of the page approves it. The key of the organisation is in Studio, so it is signed at once. */
export async function signedRules(page: Page, org: StudioOrg, ...versions: readonly OrganizationRules[]): Promise<StudioContentRulesPage> {
  return as(ADMIN, async (admin) => {
    let now: StudioContentRulesPage | null = null
    for (const rules of versions) {
      await writeRules(admin, org, rules)
      await askForRules(admin, org)
      now = await approveRules(page.request, org)
      expect(now.draft).toBeNull()
    }
    return now!
  })
}

type NotHeld = Array<{ what: string; why: string; area?: string }>
/** A Runtime that a person connected, and that says of the rules of Studio what a test wants. */
export class RulesRuntime {
  private holds: { number: number; digest: string } | null = null
  private heard: string | null = null
  takes: boolean | null = true
  problem: string | null = null
  notHeld: NotHeld = []
  private constructor(readonly of: MadeUpRuntime, readonly name: string) {}

  static async connect(request: APIRequestContext, org: StudioOrg, name: string, areas: readonly string[] = ['finance']): Promise<RulesRuntime> {
    const { pairing } = await platformClient(request).call('studio.runtimes.create', { ...at(org), body: { name } })
    const of = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    of.areas = areas.map((id) => ({ id, isTest: false, open: 0, active: [] }))
    expect((await of.pair(pairing.code)).status).toBe(200)
    return new RulesRuntime(of, name)
  }

  /** One question, as a Runtime asks every few seconds. It says what it heard of. */
  async asks(): Promise<{ number: number; digest: string } | null> {
    const { contentRules } = (await this.of.news({ contentRules: { holds: this.holds, heard: this.heard, takes: this.takes, problem: this.problem, notHeld: this.notHeld } })) as { contentRules?: { number: number; digest: string } | null }
    return contentRules ?? null
  }
  /** It asks, takes what is new, and says so. */
  async takesIt(): Promise<number | null> {
    const news = await this.asks()
    if (news) {
      expect((await this.of.send('GET', `/content-rules/${news.digest}`)).status).toBe(200)
      this.holds = news
      this.heard = news.digest
      await this.asks()
    }
    return this.holds?.number ?? null
  }
  /** It hears of what is new, and says why it does not take it. */
  async refuses(problem: string): Promise<void> {
    const news = await this.asks()
    this.heard = news!.digest
    this.problem = problem
    await this.asks()
  }
}
