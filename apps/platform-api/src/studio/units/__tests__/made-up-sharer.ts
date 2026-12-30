/** A made-up Runtime that goes by limits of units as the real one does (BLD-10): it keeps a share until it hears another one, and says which one it goes by. */
import { isDeepStrictEqual } from 'node:util'
import { StudioLinkRules, StudioLinkShare, type StudioLinkLimitNow } from '@nexgile/agent-spec/studio-link'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'

export class Sharer extends MadeUpRuntime {
  has: string | null = null
  limits = new Map<string, StudioLinkLimitNow>()
  told = new Map<string, StudioLinkShare>()
  uses(used: number, wants = used, id = 'company-own-day-tokens'): this {
    const now = this.limits.get(id)
    if (!now) throw new Error(`goes by no limit ${id}`)
    this.limits.set(id, { ...now, used, wants })
    return this
  }
  /** One question. Answers whether something new was said. */
  async asks(over: object = {}): Promise<boolean> {
    const news = (await this.news({ rules: this.has, limits: [...this.limits.values()], ...over })) as { rules?: unknown; shares?: unknown[] }
    let isNew = false
    if (news.rules !== undefined) {
      const rules = StudioLinkRules.parse(news.rules)
      if (!isDeepStrictEqual(rules, news.rules)) throw new Error('The rules have more in them than a Runtime knows')
      isNew = true
      this.has = rules.digest
      const those = rules.limits ?? []
      this.limits = new Map(those.map((limit) => [limit.id, this.limits.get(limit.id) ?? { id: limit.id, number: 0, share: 0, used: 0, wants: 0, until: limit.timeZone === null ? null : '2099-01-01T00:00:00.000Z' }]))
    }
    this.told = new Map((news.shares ?? []).map((share) => [(share as { id: string }).id, StudioLinkShare.parse(share)]))
    for (const { id, number, share } of this.told.values()) {
      const now = this.limits.get(id)
      if (!now) continue
      if (now.number !== number) isNew = true
      this.limits.set(id, { ...now, number, share })
    }
    return isNew
  }
  share(id = 'company-own-day-tokens'): number | undefined {
    return this.limits.get(id)?.share
  }
}
