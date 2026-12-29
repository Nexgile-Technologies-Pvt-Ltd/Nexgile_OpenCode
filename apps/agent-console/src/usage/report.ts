/** What the page Cost says of a month, in the words of the reader (docs/agents/usage.md). The Runtime gives every amount as text, in US dollars. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import type { AreaOfMe } from '../pages/index.ts'
import { visible } from '../ui/outside.ts'

export type Report = Answer<'usage.get'>
export type Line = Report['lines'][number]
export type Sums = Report['total']

/** In the order of the page. By day it is the page of the days, and the use of a release is in the file for programs. */
export const BY = ['package', 'agent', 'workflow', 'model', 'person', 'cost_centre'] as const
export type By = (typeof BY)[number]

/** What one person has used is shown to these. The Runtime decides it with each request. */
export const maySeePeople = ({ roles }: Pick<AreaOfMe, 'roles'>): boolean => roles.includes('administrator') || roles.includes('auditor')

export interface Asked {
  /** `2026-12`. Null: the month that runs now. */
  month: string | null
  by: By
}
/** `?month=2026-12&by=person`. What cannot be read is as if it were not there. */
export function askedOf(query: URLSearchParams): Asked {
  const month = query.get('month') ?? ''
  return { month: /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) ? month : null, by: BY.find((by) => by === query.get('by')) ?? 'agent' }
}
export const queryOf = ({ month, by }: Asked): string => new URLSearchParams({ ...(month !== null && { month }), by }).toString()

/** Somebody asks for days, and not for a month. */
export const asksForDays = (query: URLSearchParams): boolean => ['days', 'from', 'to'].some((name) => query.has(name))

const tagOf = (language: Texts['language']): string => (language === 'en' ? 'en-GB' : 'de-DE')
const middle = (month: string): number => Date.parse(`${month}-15`)
/** `December 2026` */
export const monthIn = (language: Texts['language'], month: string): string => new Intl.DateTimeFormat(tagOf(language), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(middle(month))
/** `Nov 2026` */
export const shortMonthIn = (language: Texts['language'], month: string): string => new Intl.DateTimeFormat(tagOf(language), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(middle(month))

/** `212.40`, below a heading that says of which money. Up to four places, because one call often costs less than a cent, and more for an amount that would be nothing with four. */
export const usdIn = (language: Texts['language'], usd: string): string =>
  new Intl.NumberFormat(tagOf(language), { minimumFractionDigits: 2, maximumFractionDigits: Number(usd) > 0 && Number(usd) < 0.0001 ? 6 : 4 }).format(Number(usd))

/** `31.2M`, `4,512`: the last digits of a large number say nothing to a person. The file has them all. In British English the M would be an m, which is a thousandth elsewhere. */
export const tokensIn = (language: Texts['language'], tokens: number): string =>
  tokens < 100_000 ? tokens.toLocaleString(tagOf(language)) : new Intl.NumberFormat(language === 'en' ? 'en-US' : 'de-DE', { notation: 'compact', maximumFractionDigits: 1 }).format(tokens)

/** A line says what it is about, and what that belongs to: the cost centre of a person, the package of an agent, the connection of a model. */
export interface Named {
  key: string
  name: string
  of: string
  /** The agent whose page it leads to. */
  agent: { package: string; id: string } | null
}
export function nameOf({ t }: Pick<Texts, 't'>, by: By, { payer, package: pkg, workflow, agent, model, costCentres, across }: Line): Named {
  const centres = costCentres.filter(({ id }) => id !== '').map(({ id, title }) => visible(title ?? id)).join(', ')
  const plain = (key: string, name: string, of = ''): Named => ({ key, name, of, agent: null })
  if (by === 'person' && payer) {
    const name = {
      person: visible(payer.name ?? payer.id), key: t('usage.program', { name: visible(payer.name ?? payer.id) }), gone: t('usage.gone', { number: payer.id }), people: t('usage.people'), nobody: t('usage.nobody'),
    }[payer.kind]
    return plain(`${payer.kind} ${payer.id}`, name, centres)
  }
  if (by === 'package') return plain(pkg ?? '', visible(across?.title ?? pkg ?? ''), across?.title == null ? '' : visible(pkg ?? ''))
  if (by === 'workflow') return plain(`${pkg}/${workflow?.id}`, visible(workflow?.title ?? workflow?.id ?? ''), visible(pkg ?? ''))
  if (by === 'model') return plain(`${model?.connection}/${model?.model}`, visible(model?.model ?? ''), visible(model?.connection ?? ''))
  if (by === 'cost_centre') {
    const [centre] = costCentres
    if (!centre || centre.id === '') return plain('', t('usage.noCentre'))
    return plain(centre.id, visible(centre.title ?? centre.id), centre.title === null ? '' : visible(centre.id))
  }
  if (!agent || agent.id === '') return plain(`${pkg}/`, t('usage.noAgent'), visible(pkg ?? ''))
  return { key: `${pkg}/${agent.id}`, name: visible(agent.title ?? agent.id), of: visible(pkg ?? ''), agent: agent.title === null ? null : { package: pkg!, id: agent.id } }
}

/** What only used tools cost nothing and has no run: it is in the file, and would be an empty row here. */
export const costs = ({ calls, costUsd, across }: Pick<Line, 'calls' | 'costUsd' | 'across'>): boolean => calls > 0 || Number(costUsd) > 0 || (across?.others.length ?? 0) > 0

/** How much of the whole it is, in per cent. */
export const shareOf = ({ costUsd }: Pick<Line, 'costUsd'>, total: Pick<Sums, 'costUsd'>): number => (Number(total.costUsd) > 0 ? (Number(costUsd) / Number(total.costUsd)) * 100 : 0)

/** The months to choose from, the newest first: those with any use, the one that runs, and the one that is shown. */
export const monthsFor = ({ months, month }: Pick<Report, 'months' | 'month'>, today: string): string[] => [...new Set([...months, month, today])].toSorted().reverse()

/** `2026-12`, where the area is. */
export const monthNow = (now: number, timeZone: string): string => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(now).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}`
}
