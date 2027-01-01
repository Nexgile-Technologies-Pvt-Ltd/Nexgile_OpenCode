/** The home of the map in a repository, as the page has it (USE-9): the answer of `GET …/company-map/home`, or the last one with the error. An older answer that arrives after a newer one changes nothing. */
import type { COMPANY_MAP_HOME_ROUTES, CompanyMapHome, CompanyMapHomeAnswer, CompanyMapHomeChoose, PlatformClient } from '@nexgile/platform-client'

export type HomeClient = Pick<PlatformClient<typeof COMPANY_MAP_HOME_ROUTES>, 'call'>
export interface HomeSnapshot {
  /** Null before the first answer. */
  answer: CompanyMapHomeAnswer | null
  error: unknown
}

/** How the two stand. `apart`: nothing is wrong, and somebody has to decide or to merge. */
export type Standing = 'looking' | 'stopped' | 'apart' | 'in_step'
export const standingOf = ({ isLooking, problem, waits, request }: Pick<CompanyMapHome, 'isLooking' | 'problem' | 'waits' | 'request'>): Standing =>
  isLooking ? 'looking' : problem !== null ? 'stopped' : waits > 0 || (request !== null && request.state !== 'merged') ? 'apart' : 'in_step'

/** How long until the next look at the answer: while the repository is looked at people watch, and otherwise somebody can push at any time. */
export const readAgainMs = (answer: CompanyMapHomeAnswer | null): number | null => (answer?.home ? (answer.home.isLooking ? 2_000 : 20_000) : null)

export class HomeStore {
  private snapshot: HomeSnapshot = { answer: null, error: null }
  private readonly listeners = new Set<() => void>()
  /** Only the answer to the last question counts. */
  private asked = 0

  constructor(private readonly client: HomeClient, private readonly orgId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  readonly getSnapshot = (): HomeSnapshot => this.snapshot
  private say(next: Partial<HomeSnapshot>): void { this.snapshot = { ...this.snapshot, ...next }; for (const listener of this.listeners) listener() }

  /** Never throws: what the page shows stays, with the error beside it. */
  async read(): Promise<void> {
    const mine = ++this.asked
    try {
      const answer = await this.client.call('companyMapHome.get', { params: { orgId: this.orgId } })
      if (mine === this.asked) this.say({ answer, error: null })
    } catch (error) {
      if (mine === this.asked) this.say({ error })
    }
  }

  readonly choose = (body: CompanyMapHomeChoose): Promise<void> => this.act(() => this.client.call('companyMapHome.choose', { params: { orgId: this.orgId }, body }))
  readonly look = (): Promise<void> => this.act(() => this.client.call('companyMapHome.look', { params: { orgId: this.orgId } }))
  readonly leave = (): Promise<void> => this.act(() => this.client.call('companyMapHome.leave', { params: { orgId: this.orgId } }))

  private async act(call: () => Promise<CompanyMapHomeAnswer>): Promise<void> {
    const answer = await call()
    this.asked++
    this.say({ answer, error: null })
  }
}
