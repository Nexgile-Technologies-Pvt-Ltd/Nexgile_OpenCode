/** What the page says about the fields of a thing (ONE-5), and the file with the records that differ. Nothing in here knows a page. */
import type { TFunction } from 'i18next'
import type { MapDifferKind, MapFieldDifferences, MapLeadReason, MapSystem, MapThingField } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { type CsvSeparator, csvFile } from '@nexgile/shared/audit/csv'
import { formatNumber, formatPercent } from '../../format'
import { fieldsOf, withField } from '../../studio/ontology/questions/form-parts'

/** Fields that only one system has are not why somebody comes here. */
export const FIRST_ONLY = 3

/** What a thing says after this decision, without changing anything else of it. Null: nobody leads for this field. */
export function withLead(content: Record<string, unknown>, field: string, part: string | null): Record<string, unknown> {
  const leads = withField(fieldsOf(content.leads), field, part ?? undefined)
  return withField(content, 'leads', Object.keys(leads).length > 0 ? leads : undefined)
}
/** What the entry says now, also when nobody has approved it yet. */
export const leadIn = (content: Record<string, unknown>, field: string): string | null => {
  const leads = fieldsOf(content.leads)
  return Object.hasOwn(leads, field) && typeof leads[field] === 'string' ? leads[field] : null
}

export const nameIn = (systems: readonly MapSystem[], part: string): string => systems.find((one) => one.part === part)?.name ?? part

/** What a person has chosen and not sent yet. `from`: what the entry said when they opened the dialog. */
export interface LeadChoice { part: string | null; from: string | null }
/** What is chosen in the dialog. The proposal is chosen where nobody has decided: one press less, and the person sees why. `isOther`: somebody else has decided since it was opened. */
export function choiceNow(kept: LeadChoice | null, { opened, now, proposed, parts }: { opened: string | null; now: string | null; proposed: string | null; parts: readonly string[] }): { chosen: string | null; from: string | null; isOther: boolean } {
  const own = kept && (kept.part === null || parts.includes(kept.part)) ? kept : null
  const from = own ? own.from : opened
  return { chosen: own ? own.part : (now ?? proposed), from, isOther: now !== from }
}
/** What an answer does where the systems differ. Null: they cannot, or nobody here hears that there is another one. */
export function whenWords(t: TFunction, { state, parts }: Pick<MapThingField, 'state' | 'parts'>, systems: readonly MapSystem[]): string | null {
  const many = parts.length > 2 ? 'more' : 'two'
  if (state === 'decided') return t(`companyMap.leading.counts.${many}`, { system: nameIn(systems, parts[0]!) })
  return state === 'open' ? t(`companyMap.leading.both.${many}`) : null
}

/** In how many records they do not say the same, and below it what is not counted there. */
export function numberWords(t: TFunction, { numbers, state, parts }: Pick<MapThingField, 'numbers' | 'state' | 'parts'>, systems: readonly MapSystem[]): { first: string; more: string[] } | null {
  if (!numbers) return null
  const { differ, compared, spelling, apart, empty } = numbers
  return {
    first: t('companyMap.leading.of', { differ: formatNumber(differ), compared: formatNumber(compared) }),
    more: [
      ...(spelling > 0 ? [t('companyMap.leading.spelling', { number: formatNumber(spelling) })] : []),
      ...(apart > 0 ? [t('companyMap.leading.apart', { number: formatNumber(apart) })] : []),
      ...(empty > 0 && state === 'decided' ? [t('companyMap.leading.empty', { count: empty, number: formatNumber(empty), system: nameIn(systems, parts[0]!) })] : []),
    ],
  }
}

/** What speaks for a system. A share is never rounded to one that is not true: 99.6 percent is not all of them. */
const shareWords = (share: number): string => formatPercent(share >= 1 ? 100 : Math.min(99, Math.round(share * 100)))
export function reasonWords(t: TFunction, reason: MapLeadReason): string {
  if (reason.why === 'fuller') return t('companyMap.leading.reason.fuller', { share: shareWords(reason.share), other: shareWords(reason.other) })
  return reason.why === 'newer' ? t('companyMap.leading.reason.newer', { of: formatNumber(reason.of), times: formatNumber(reason.times) }) : t('companyMap.leading.reason.entered')
}

/** Every field that several systems have, and the first ones that only one has, in the order of the thing. */
export function shownFields(fields: readonly MapThingField[], isAll: boolean): MapThingField[] {
  let only = 0
  return fields.filter(({ state }) => state !== 'only' || isAll || ++only <= FIRST_ONLY)
}

/** Two amounts in two currencies stand with those that differ: somebody has to look at them. */
export const LISTS = { different: ['different', 'apart'], spelling: ['spelling'] } as const satisfies Record<string, readonly MapDifferKind[]>
export type ListOf = keyof typeof LISTS

export const keyWords = (key: readonly string[]): string => key.join(' · ')
/** The records as a file for a spreadsheet: what looks like a formula stays a text, and a number stays a number. */
export function fileOf(t: TFunction, { parts, leads, items }: Pick<MapFieldDifferences, 'parts' | 'leads' | 'items'>, separator: CsvSeparator): string {
  const hasLabel = items.some(({ label }) => label !== null)
  const hasNewest = items.some(({ newest }) => newest !== null)
  const head = [t('companyMap.leading.list.key'), ...(hasLabel ? [t('companyMap.leading.list.name')] : []), ...parts.map(({ part, name }) => (part === leads ? `${name} (${t('companyMap.leading.list.counts')})` : name)), ...(hasNewest ? [t('companyMap.leading.list.newest')] : [])]
  const rows = items.map(({ key, label, values, newest }) => [keyWords(key), ...(hasLabel ? [label] : []), ...values, ...(hasNewest ? [newest === null ? null : nameIn(parts, newest)] : [])])
  return csvFile([head, ...rows], separator, { keepsNumbers: true })
}

/** A name for the file that every system takes. */
export const fileName = (t: TFunction, title: string): string => `${[...t('companyMap.leading.list.file', { field: title })].slice(0, 80).join('').replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]+/gu, ' ').replace(/\s+/g, ' ').trim()}.csv`

/** Why the records cannot be listed now. Where the source said it itself, its sentence names it and is enough, except for a limit, which somebody can change. */
export function noListWords(t: TFunction, { reason, said }: NonNullable<MapFieldDifferences['why']>): string {
  const ours = t(`companyMap.leading.list.why.${reason}`)
  return said === null ? ours : reason === 'limit' ? `${ours} ${written(said)}` : written(said)
}
