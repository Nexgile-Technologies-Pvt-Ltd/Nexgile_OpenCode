/** Agents with which people without an account talk (#2177, docs/agents/public-agents.md), as the page "Public agents" says how it goes for them. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Shown } from '../state/console.tsx'

export type Opened = Answer<'public_agents.list'>
export type OpenedAgent = Opened['agents'][number]
export type Choice = Opened['choices'][number]
export type Counts = OpenedAgent['today']['counts']
export type Question = Answer<'public_agents.unanswered'>['questions'][number]

export interface OfAgents {
  area: string
  known: Shown<Opened>
}

export const nameOf = ({ release, name }: Pick<OpenedAgent, 'release' | 'name'>): string => release?.name ?? name

/** `https://agents.example/talk/shop/help`. */
export const pageOf = (address: string, area: string, name: string): string => `${address}/talk/${encodeURIComponent(area)}/${name}`
export const lineOf = (page: string): string => `<script async src="${page}/window.js"></script>`

/** Where a program of somebody else reads what this agent is (A2A 1.0). */
export const cardOf = (page: string): string => `${page}/a2a/.well-known/agent-card.json`

/** `shop.example`, because every website begins with https:// but on a developer's machine. */
export const shortSite = (site: string): string => site.replace(/^https:\/\//, '')

const REFUSED = ['too_fast', 'limit', 'site', 'riddle', 'money', 'content', 'wrong'] as const
/** Counted by whom it held off, and not by how often. */
const BY_WHOM: ReadonlySet<string> = new Set(['too_fast', 'limit', 'money', 'site'])
/** What was held off today, as one sentence. Null: nothing was. */
export function refusedWords({ t, language }: Pick<Texts, 't' | 'language'>, counts: Counts): string | null {
  const said = REFUSED.flatMap((what) => {
    const { count = 0, who = 0 } = counts[what] ?? {}
    return count === 0 ? [] : [t(`public.refused.${what}` satisfies TextKey, { count: BY_WHOM.has(what) ? who : count })]
  })
  return said.length === 0 ? null : new Intl.ListFormat(language, { type: 'unit' }).format(said)
}

/** `2.10 of 10.00 USD`. */
export function costWords({ t, language }: Pick<Texts, 't' | 'language'>, used: string, most: string): string {
  const amount = (usd: string): string => new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { minimumFractionDigits: 2, maximumFractionDigits: Number(usd) > 0 && Number(usd) < 0.1 ? 4 : 2 }).format(Number(usd))
  return t('public.today.cost.of', { used: amount(used), most: amount(most) })
}
