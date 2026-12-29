/** The three products as the first page shows them: their icon, their words and where one starts in them. */
import { Bot, FileText, MessagesSquare, type LucideIcon } from 'lucide-react'
import type { WorkArea } from '@nexgile/platform-client'
import { coworkPath } from '../cloud/agents/agents-model'
import type { HomeProduct } from './suggest-product'

interface ProductWords {
  Icon: LucideIcon
  name: string
  /** What it is for, in four or five words. */
  does: string
  /** The button of the box while this product fits the words. */
  start: string
  /** Why it fits. */
  reason: string
}

export const PRODUCTS: Readonly<Record<HomeProduct, ProductWords>> = {
  agents: { Icon: MessagesSquare, name: 'web.shell.products.agents', does: 'web.home.products.agents.does', start: 'web.home.products.agents.start', reason: 'web.home.products.agents.reason' },
  specs: { Icon: FileText, name: 'web.shell.products.specs', does: 'web.home.products.specs.does', start: 'web.home.products.specs.start', reason: 'web.home.products.specs.reason' },
  studio: { Icon: Bot, name: 'web.shell.products.studio', does: 'web.home.products.studio.does', start: 'web.home.products.studio.start', reason: 'web.home.products.studio.reason' },
}

const START = { specs: 'specs/start', studio: 'studio/start' } as const

/** The page of the product that begins with the person's words (`draft.ts`). */
export const startPath = (orgSlug: string, product: HomeProduct): string => product === 'agents' ? coworkPath(orgSlug) : `/o/${encodeURIComponent(orgSlug)}/${START[product]}`

const FIRST: Readonly<Record<WorkArea, readonly HomeProduct[]>> = {
  product: ['specs', 'agents', 'studio'],
  engineering: ['agents', 'specs', 'studio'],
  operations: ['studio', 'agents', 'specs'],
  it: ['agents', 'specs', 'studio'],
}

/** The products that are on, the one of the person's work first (`WORK_AREAS`); Cowork first for whoever said nothing. An organisation without AI has Specs. */
export function productsFor(area: WorkArea | null | undefined, on: { specs: boolean; studio: boolean; ai: boolean }): HomeProduct[] {
  return FIRST[area ?? 'engineering'].filter(product => product === 'agents' ? on.ai : on[product])
}
