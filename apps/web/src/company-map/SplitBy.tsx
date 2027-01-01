/**
 * By what a number of the company map can be split (ACR-7, docs/agents/questions.md): by time, and by each field that lies on a way on which no row counts twice. The map says it, so nobody has
 * to guess. It is there for the text that counts, and only for whoever may ask its sources.
 */
import { written } from '@nexgile/agent-spec/signs'
import type { COMPANY_MAP_NUMBER_ROUTES, CompanyMapNumberOffer, PlatformClient } from '@nexgile/platform-client'
import { isGone, useAnswer } from '../cloud/use-answer'
import { formatList, formatNumber } from '../format'
import { SecondaryButton } from '../pages/page-parts'
import { useMapText } from '../studio/ontology/map-text'

export type NumbersClient = Pick<PlatformClient<typeof COMPANY_MAP_NUMBER_ROUTES>, 'call'>
/** The most that the list of numbers gives at once. */
const MOST = 100

/** The fields by their table or thing, and apart from them those of which each value stands for a single one. */
export function groupsOf(splits: CompanyMapNumberOffer['splits']): { groups: Array<{ table: string; way: readonly string[]; fields: string[] }>; single: string[] } {
  const common = splits.filter(({ isPrivate }) => !isPrivate)
  const groups = [...Map.groupBy(common, ({ by }) => by.slice(0, by.indexOf('.')))].map(([name, all]) => {
    // "Region (Customer)": the name of the table stands behind each field of it
    const [, table] = /\(([^()]*)\)$/.exec(all[0]!.title) ?? []
    const end = table === undefined ? '' : ` (${table})`
    return { table: table ?? name, way: all[0]!.way, fields: all.map(({ title }) => (title.endsWith(end) ? title.slice(0, title.length - end.length) : title)) }
  })
  return { groups, single: splits.filter(({ isPrivate }) => isPrivate).map(({ title }) => title) }
}

export function SplitBy({ id, revision, orgId, client }: { id: string; revision: number; orgId: string; client: NumbersClient }) {
  const t = useMapText()
  const read = useAnswer(`${orgId} ${id} ${revision}`, async (signal) => {
    const { numbers } = await client.call('companyMapNumbers.list', { params: { orgId }, query: { search: id, limit: MOST } }, { signal })
    return { offer: numbers.find((one) => one.id === id) ?? null }
  })
  // whoever may not ask it reads the rest of the page as before
  const offer = read.isOther ? null : read.value?.offer
  if (read.error !== null && !isGone(read.error)) {
    return (
      <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-number-splits="failed">
        <p role="status" className="text-secondary">{t('companyMap.card.splitNotRead')}</p>
        <SecondaryButton onClick={read.again}>{t('common.retry')}</SecondaryButton>
      </div>
    )
  }
  if (!offer) return null
  const { groups, single } = groupsOf(offer.splits)
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-number-splits={offer.splits.length}>
      <h3 className="font-medium">{t('companyMap.card.splitBy')}</h3>
      <ul role="list" className="flex min-w-0 list-disc flex-col gap-0.5 ps-5">
        <li dir="auto" className="wrap-anywhere" data-split-time={offer.noDays === null}>{offer.noDays ?? t('companyMap.card.splitTime')}</li>
        {groups.map(({ table, way, fields }) => (
          <li key={table} dir="auto" className="wrap-anywhere" data-split-of={table}>
            {t(way.length > 0 ? 'companyMap.card.splitOver' : 'companyMap.card.splitOf', { table: written(table), way: formatList(way.map((one) => written(one))), fields: formatList(fields.map((one) => written(one))) })}
          </li>
        ))}
      </ul>
      {single.length > 0 && (
        <details className="min-w-0" data-split-single={single.length}>
          <summary className="w-fit max-w-full cursor-pointer rounded-sm text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:py-2.5">{t('companyMap.card.splitSingle', { count: single.length, number: formatNumber(single.length) })}</summary>
          <p dir="auto" className="mt-1 ps-5 wrap-anywhere">{formatList(single.map((one) => written(one)))}</p>
        </details>
      )}
    </div>
  )
}
