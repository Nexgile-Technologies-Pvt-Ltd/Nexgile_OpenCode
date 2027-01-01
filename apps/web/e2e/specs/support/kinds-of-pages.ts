/**
 * Every kind of page of a project, for a test that does the same on each of them: the pages that `buildBigProject` makes, and whatever they lead to.
 * Two pages of one kind differ only in what they show: `/items/SHOP-1` and `/items/SHOP-2`, or two features.
 *
 * `NEXGILE_PAGES='requirements, tools'` looks only at the pages whose address has one of these words.
 */
import type { Page } from '@playwright/test'
import type { BigProject } from './big-project.ts'
import { specsPaths } from './specs-fixtures.ts'

const NAMED = /^(s|features|design|product|skills|knowledge)$/

/** Pages that no link leads to in the shape that matters, or that should come early. */
const firstOf = (shop: BigProject): string[] => [
  '', '/tools', '/settings/general', '/new', '/items/board', '/items/roadmap', '/design?view=list', '/design?view=text', '/features/saved-basket', '/design/checkout-service', '/product/who-buys-here',
  ...['requirements', 'design', 'tasks', 'impact', 'plan'].map((tab) => `/s/${shop.specs[0]!.slug}/${tab}`),
  `/knowledge/${shop.files[0]}`, `/items/${shop.items[9]}`, '/tests/cases/1', `/tests/runs/${shop.testRunId}`, `/feedback/themes/${shop.themes[0]}`, `/feedback/${shop.feedback[0]}`,
  `/automations/${shop.automationId}`, `/automations/runs/${shop.automationRunId}`,
]

/** `/items/SHOP-10` → `/items/*`. */
export const kindOf = (path: string): string => path.split('/').map((part, at, [, place]) => ((at === 2 && NAMED.test(place!)) || (at > 1 && /\d/.test(part)) ? '*' : part)).join('/')

export class KindsOfPages {
  readonly base: string
  /** Addresses inside the project, without `base`, that nobody has looked at yet. */
  readonly left: string[]
  private readonly kinds: Set<string>
  private readonly asked = (process.env.NEXGILE_PAGES ?? '').split(',').map((one) => one.trim()).filter(Boolean)

  constructor(shop: BigProject) {
    this.base = specsPaths.project(shop.team.orgSlug, shop.project.key)
    this.left = firstOf(shop).filter((path) => this.isAsked(path))
    this.kinds = new Set(this.left.map(kindOf))
  }

  private isAsked(path: string): boolean {
    return this.asked.length === 0 || this.asked.some((one) => path.includes(one))
  }

  /** The links of an open page that lead to a kind that was not there yet. */
  async follow(page: Page): Promise<void> {
    const links = await page.locator('a[href]').evaluateAll((all) => all.flatMap((a) => ((a as HTMLAnchorElement).origin === location.origin ? [(a as HTMLAnchorElement).pathname] : [])))
    for (const to of links) {
      const path = to.startsWith(`${this.base}/`) ? to.slice(this.base.length) : null
      if (path === null || this.kinds.has(kindOf(path)) || !this.isAsked(path)) continue
      this.kinds.add(kindOf(path))
      this.left.push(path)
    }
  }
}
