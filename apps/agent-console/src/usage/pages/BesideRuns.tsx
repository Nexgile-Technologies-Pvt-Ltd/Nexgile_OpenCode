/** What models cost that no run has asked, such as judges, checks of texts and questions about a run: none of it is in the numbers of the page Cost. */
import { dollarsIn } from '../../agents/words.ts'
import type { Answer } from '../../api/client.ts'
import { Section } from '../../inbox/pages/parts.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { MayCome } from '../../ui/Page.tsx'
import { dayIn } from '../../ui/time.ts'
import type { AreaOfMe } from '../../pages/index.ts'

const EVERY_MS = 60_000

type What = Answer<'costs.beside_runs'>['lines'][number]['what']
/** Where somebody sees more of it, and says how much it may cost: the part of the area that has the page, and the page. */
const PAGES: Partial<Record<What, [part: string, page: string]>> = { quality: ['quality', 'quality'], pages: ['files', 'page-reading'] }

export function BesideRuns({ area, from, to }: { area: AreaOfMe; from: string; to: string }) {
  const { t, language } = useTexts()
  const known = useAnswer('costs.beside_runs', { params: { area: area.id }, query: { from, to } }, { every: EVERY_MS })
  const { data } = known
  if (!data) return <MayCome known={known} />
  if (data.lines.length === 0) return null
  const pageOf = (what: What): string | null => {
    const [part, page] = PAGES[what] ?? []
    return page !== undefined && area.features?.some((name) => name === part) ? areaPath(area.id, page) : null
  }
  return (
    <Section title={t('agents.cost.beside')}>
      <p className="mb-3 text-label text-secondary">
        {t('agents.cost.beside.what')}
        {data.lines.some(({ what }) => what === 'checks') && <> {t('agents.cost.beside.checksOfRuns')}</>}
        {data.countedFrom !== null && data.countedFrom > from && <> {t('agents.cost.beside.since', { day: dayIn(language, data.countedFrom) })}</>}
      </p>
      <div className="rounded-lg border bg-paper">
        <p className="flex flex-wrap justify-between gap-x-4 border-b border-subtle px-4 py-3 font-medium">
          <span>{t('agents.cost.total')}</span>
          <span className="tabular-nums">{dollarsIn(language, data.costUsd)}</span>
        </p>
        <ul className="divide-y divide-subtle">
          {data.lines.map(({ what, calls, callsWithoutPrice, costUsd }) => {
            const page = pageOf(what)
            return (
              <li key={what} className="px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p className="min-w-0 break-words">
                    {page === null ? (
                      t(`agents.cost.beside.of.${what}`)
                    ) : (
                      <Link to={page} className="underline underline-offset-2">
                        {t(`agents.cost.beside.of.${what}`)}
                      </Link>
                    )}
                  </p>
                  <p className="tabular-nums">{dollarsIn(language, costUsd)}</p>
                </div>
                <p className="text-label text-secondary">{t('agents.cost.calls', { count: calls })}</p>
                {callsWithoutPrice > 0 && <p className="text-label font-medium text-destructive">{t('agents.cost.noPrice.row', { count: callsWithoutPrice })}</p>}
              </li>
            )
          })}
        </ul>
      </div>
    </Section>
  )
}
