/** Where the newest version works (SAF-1): each area of each connected Runtime, with the version there and why it is not the newest. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioContentRulesRuntime } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { studioRuntimesPath } from '../paths'
import { Card } from './parts'
import { isWell, notHeldWords, reachWords } from './words'

/** A Runtime can have hundreds of areas, and one version works in all of them. */
const AREAS = 6

export function Where({ number, runtimes, now, orgSlug }: { /** Null: no version was signed yet. */ number: number | null; runtimes: readonly StudioContentRulesRuntime[]; now: number; orgSlug: string }) {
  const { t } = useTranslation()
  // what needs somebody stands first, however many Runtimes there are
  const inOrder = [...runtimes.filter((runtime) => !isWell(runtime)), ...runtimes.filter(isWell)]
  return (
    <Card title={number === null ? t('studio.contentRules.where.titleNone') : t('studio.contentRules.where.title', { number })} name="where">
      {runtimes.length === 0 ? (
        <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-rules-where-none="">
          <p>{t('studio.contentRules.where.none')}</p>
          <ShellLink href={studioRuntimesPath(orgSlug)} className={`${LINK} self-start`}>{t('studio.home.runtimes')}</ShellLink>
        </div>
      ) : (
        <div className="max-h-[28rem] min-w-0 overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent" role="region" aria-label={t('studio.contentRules.where.table')} tabIndex={0}>
        <table className="w-full border-collapse text-start text-label-sm" aria-label={t('studio.contentRules.where.table')}>
          <thead>
            <tr className="text-secondary">
              <th scope="col" className="w-[45%] py-1.5 pe-2 text-start font-normal">{t('studio.contentRules.where.area')}</th>
              <th scope="col" className="px-2 py-1.5 text-start font-normal">{t('studio.contentRules.where.version')}</th>
              <th scope="col" className="w-4 py-1.5"><span className="sr-only">{t('studio.contentRules.where.state')}</span></th>
            </tr>
          </thead>
          {inOrder.map((runtime) => <OfRuntime key={runtime.id} runtime={runtime} now={now} />)}
        </table>
        </div>
      )}
      {runtimes.some(({ reach }) => reach === 'undecided') && <p className="text-label-sm text-secondary" data-rules-undecided="">{t('studio.contentRules.where.undecided')}</p>}
    </Card>
  )
}

function OfRuntime({ runtime, now }: { runtime: StudioContentRulesRuntime; now: number }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useState(false)
  const { id, number, areas, notHeld, reach } = runtime
  const name = written(runtime.name)
  const why = reachWords(t, runtime, now)
  const well = isWell(runtime)
  const everywhere = notHeld.filter(({ area }) => area === undefined)
  // an area where something does not hold is never behind the button
  const troubled = areas.filter((area) => notHeld.some((one) => one.area === area))
  const inOrder = [...troubled, ...areas.filter((area) => !troubled.includes(area))]
  const shown = showsAll || areas.length <= AREAS + 1 ? inOrder : inOrder.slice(0, Math.max(AREAS, troubled.length))
  const rest = areas.length - shown.length
  const version = [number === null ? t('studio.contentRules.where.noVersion') : String(number), ...(why === null ? [] : [why])].join(' · ')
  return (
    <tbody data-rules-runtime={id} data-reach={reach} data-number={number ?? undefined}>
      {(shown.length === 0 ? [null] : shown).map((area, index) => {
        const here = [...(index === 0 ? everywhere : []), ...notHeld.filter((one) => one.area !== undefined && one.area === area)]
        const isGood = well || (reach === 'holds' && everywhere.length === 0 && here.length === 0)
        return (
          <tr key={area ?? ''} className="border-t border-border align-top" data-rules-area={area ?? ''}>
            <th scope="row" className="min-w-0 py-2 pe-2 text-start font-normal wrap-anywhere"><span dir="auto">{area === null ? name : t('studio.contentRules.where.runtimeArea', { name, area: written(area) })}</span></th>
            <td className="min-w-0 px-2 py-2 wrap-anywhere">
              {version}
              {here.length > 0 && <ul role="list" className="mt-1 flex flex-col gap-0.5 text-secondary">{here.map((one) => <li key={`${one.what} ${one.why}`} data-rules-not-held={one.what}>{notHeldWords(t, one)}</li>)}</ul>}
            </td>
            <td className="py-2 text-end"><span className={`mt-1.5 inline-block size-2 rounded-full ${isGood ? 'bg-success' : 'bg-[color:var(--info-solid)]'}`} data-dot={isGood ? 'good' : 'attention'}><span className="sr-only">{t(isGood ? 'studio.contentRules.where.good' : 'studio.contentRules.where.attention')}</span></span></td>
          </tr>
        )
      })}
      {(rest > 0 || showsAll) && (
        <tr className="border-t border-border">
          <td colSpan={3} className="py-1"><button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className={`${LINK} min-h-9`} data-rules-more-areas="">{showsAll ? t('studio.contentRules.where.fewer', { name }) : t('studio.contentRules.where.more', { count: rest, number: formatNumber(rest), name })}</button></td>
        </tr>
      )}
    </tbody>
  )
}
