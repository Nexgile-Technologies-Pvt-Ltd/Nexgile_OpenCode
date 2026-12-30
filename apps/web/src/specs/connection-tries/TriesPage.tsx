/**
 * SWI-2: `/operate/connections`, for the people who run the product (docs/specs/connection-tries.md): what arrives by itself from another
 * system, whether somebody tried it with a real account, and where it is on. `/operate/connections/<place>` leads through one try
 * (`TryPlacePage.tsx`). The settings of the installation name these people; for everybody else there is no such page, and the server says so.
 */
import { useCallback, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectionTry } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE } from '../../pages/page-headings'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { statusOf } from '../../shell/errors'
import NotFoundPage from '../../shell/NotFoundPage'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import type { ShellPageProps } from '../../shell/routes'
import { useShellTitle } from '../../shell/titles'
import { useKeptAnswer, useRead } from '../../studio/changes/use-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PAGE, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { StateChip } from './parts'
import { costKey, nameKey, placeOf, pressKey, tryPath, tryProblem } from './tries-model'
import { TryPlacePage } from './TryPlacePage'

const REFRESH_MS = 60_000
const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'
const CELL = 'min-w-0 py-2.5 align-top wrap-anywhere max-lg:py-0 lg:border-t lg:border-border lg:px-3'

export default function TriesPage({ params, client = platform }: Partial<ShellPageProps> & { client?: SpecsClient }) {
  const word = params?.place
  const place = placeOf(word)
  if (word !== undefined && !place) return <NotFoundPage />
  return place ? <TryPlacePage key={place} client={client} place={place} /> : <Places client={client} />
}

function Places({ client }: { client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('specs.tries.title')
  const read = useCallback((signal: AbortSignal) => client.call('me.connectionTries.list', {}, { signal }), [client])
  const answer = useRead(read)
  const { value, error } = useKeptAnswer(answer)
  usePeriodicRefresh(() => !answer.reading && answer.again(), REFRESH_MS)
  if (error !== null && statusOf(error) === 404) return <NotFoundPage />
  return (
    <div className={`${SPECS_PAGE} mx-auto max-w-7xl`} data-tries="" data-ready={value ? '' : undefined}>
      <header className="flex min-w-0 max-w-4xl flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('specs.tries.title')}</h1>
        <p className={PAGE_DESCRIPTION}>{t('specs.tries.intro')}</p>
      </header>
      {error !== null && <SpecsProblemNotice problem={tryProblem(error)} onRetry={answer.again} retrying={answer.reading} />}
      {!value && error === null && <SkeletonRows rows={12} label={t('specs.tries.loading')} />}
      {value && (
        <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.tries.table.title')}</h2>
            <p className="text-label-sm text-secondary">{t('specs.tries.table.for')}</p>
          </div>
          <table className="w-full min-w-0 text-label-sm max-lg:block" aria-labelledby={`${id}-title`}>
            <thead className="max-lg:sr-only">
              <tr>
                <th scope="col" className={HEAD}>{t('specs.tries.table.what')}</th>
                <th scope="col" className={HEAD}>{t('specs.tries.table.triedWith')}</th>
                <th scope="col" className={HEAD}>{t('specs.tries.table.state')}</th>
                <th scope="col" className={HEAD}><span className="sr-only">{t('specs.tries.table.action')}</span></th>
              </tr>
            </thead>
            <tbody className="max-lg:flex max-lg:flex-col max-lg:divide-y max-lg:divide-border">
              {value.items.map((one) => <Row key={one.place} one={one} />)}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

function Row({ one }: { one: ConnectionTry }) {
  const { t } = useTranslation()
  const press = pressKey(one)
  const name = t(nameKey(one.place))
  const day = one.proof && formatDate(one.proof.at)
  return (
    <tr className="max-lg:flex max-lg:flex-col max-lg:items-start max-lg:gap-1.5 max-lg:py-3" data-try-row={one.place} data-try-state={one.state}>
      <th scope="row" className={`${CELL} text-start font-normal lg:w-[38%]`}>
        <span className="block text-label font-semibold">{name}</span>
        <span className="block text-secondary" data-try-need="">{t('specs.tries.needsAndCost', { need: t(`specs.tries.need.${one.needs[0]}`), cost: t(costKey(one.cost, true)) })}</span>
      </th>
      <td className={`${CELL} lg:w-[24%]`} data-tried-with="">{!one.proof ? t('specs.tries.madeUp') : one.proof.by ? t('specs.tries.realAccount', { day, name: one.proof.by }) : t('specs.tries.realAccountNobody', { day })}</td>
      <td className={CELL}><StateChip one={one} /></td>
      <td className={`${CELL} text-end lg:w-px`}>
        <ShellLink
          href={tryPath(one.place)}
          aria-label={t(press.whole, { name })}
          className="inline-flex min-h-8 items-center justify-center rounded-lg border border-border bg-background px-3 text-label-sm font-medium whitespace-nowrap outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11"
          data-try-open={one.place}
        >
          {t(press.short)}
        </ShellLink>
      </td>
    </tr>
  )
}
