/** "Copied from public code?" on the page Searches (SCN-7, docs/cloud/public-code-check.md): what the newest check found, and what the organisation wants there. */
import { useTranslation } from 'react-i18next'
import type { PublicCodeCheck, PublicCodeHit, PublicCodeOverview } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, LINK } from '../looks'
import { checksPath } from './asked'
import { ActionMark, mark, marked, NewLines, NotRead } from './parts'
import { publicCodeProblem } from './problems'
import { useOverview, type PublicCodeClient } from './use-public-code'
import { againstWords, byWeight, counted, fileName, linesOf, projectWords, WHY_KEYS } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const REFRESH_MS = 60_000

/** Of which pull request, or of which branch as long as there is none. */
function Of({ check: { pullRequest, branch } }: { check: PublicCodeCheck }) {
  const number = pullRequest && `#${pullRequest.number}`
  return pullRequest && /^https?:\/\//i.test(pullRequest.url)
    ? <a href={pullRequest.url} target="_blank" rel="noopener noreferrer" className={LINK} data-pull-request="">{number}</a>
    : <span className="font-medium" data-branch="">{number ?? written(branch)}</span>
}

function Found({ hit, check }: { hit: PublicCodeHit; check: PublicCodeCheck }) {
  const { t } = useTranslation()
  const text = counted(t, 'web.publicCode.card.hit', linesOf(hit), { file: mark('file'), licence: mark('licence') })
  const more = check.hits.length - 1
  return (
    <>
      <p className="max-w-full min-w-0 text-label wrap-anywhere" data-found="">
        <Of check={check} /> · {marked(text, { file: <code className="font-mono" title={written(hit.path)}>{fileName(hit.path)}</code>, licence: <strong className="font-semibold">{written(hit.project.licence)}</strong> })}
      </p>
      <NewLines hit={hit} />
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label">{hit.isAllowed ? t('web.publicCode.allowed') : <>{t('web.publicCode.card.rule')} <ActionMark action={hit.action} /></>}</p>
      <p className="max-w-full text-label-sm text-secondary wrap-anywhere" data-project="">{t('web.publicCode.card.project', { project: projectWords(hit.project) })}{more > 0 && ` ${counted(t, 'web.publicCode.card.more', more)}`}</p>
    </>
  )
}

function Newest({ check }: { check: PublicCodeCheck }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const hit = byWeight(check.hits)[0]
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-2" data-newest={check.state}>
      {hit && <Found hit={hit} check={check} />}
      {!hit && check.state === 'not_checked' && <p className="text-label wrap-anywhere" data-not-checked=""><Of check={check} /> · <strong className="font-semibold">{t('web.publicCode.state.not_checked')}</strong> {check.whys.map((why) => t(WHY_KEYS[why])).join(' ')}</p>}
      {!hit && check.state !== 'not_checked' && <p className="text-label wrap-anywhere" data-nothing-found=""><Of check={check} /> · {counted(t, 'web.publicCode.card.nothing', check.lines)}</p>}
      {check.state === 'partly' && <p className="text-label-sm" data-partly="">{t('web.publicCode.state.partly')} {check.whys.map((why) => t(WHY_KEYS[why])).join(' ')}</p>}
      <p className="text-label-sm text-secondary wrap-anywhere">
        <span data-against="">{againstWords(t, check)}</span> <span data-of-repository="">{written(check.repository.fullName)}, <time dateTime={check.createdAt} title={formatDateTime(check.createdAt)}>{formatRelative(check.createdAt)}</time></span>
      </p>
    </div>
  )
}

export function CardOf({ overview, href, isOther = false }: { overview: PublicCodeOverview; href: string; isOther?: boolean }) {
  const { t } = useTranslation()
  const { settings, latest, set, counts, mayManage } = overview
  const nobodyCompares = set === null && settings.service === null
  return (
    <section aria-labelledby="public-code" aria-busy={isOther || undefined} className={`${CARD} flex flex-col items-start gap-2.5 p-4 ${isOther ? 'opacity-60' : ''}`} data-public-code={settings.isOn ? 'on' : 'off'}>
      <h2 id="public-code" className="text-label-lg font-semibold">{t('web.publicCode.title')}</h2>
      {!settings.isOn && <p className="text-label" data-is-off="">{t('web.publicCode.card.off')} {!mayManage && t('web.publicCode.card.whoTurnsOn')}</p>}
      {settings.isOn && nobodyCompares && <p className="text-label" data-nobody-compares="">{t('web.publicCode.set.none')}</p>}
      {latest ? <Newest check={latest} /> : settings.isOn && <p className="text-label text-secondary" data-no-check="">{t('web.publicCode.card.noneYet')}</p>}
      {counts.checks > 0 && (
        <p className="text-label-sm text-secondary" data-counts="">
          {[counted(t, 'web.publicCode.counts.checks', counts.checks), counts.withHits > 0 && t('web.publicCode.counts.withHits', { number: formatNumber(counts.withHits) }), counts.notChecked > 0 && t('web.publicCode.counts.notChecked', { number: formatNumber(counts.notChecked) })].filter(Boolean).join(', ')}
        </p>
      )}
      <ShellLink href={href} className={`${LINK} inline-flex min-h-6 items-center`} data-all-checks="">{t(!settings.isOn && !latest && mayManage ? 'web.publicCode.card.setUp' : 'web.publicCode.card.all')}</ShellLink>
    </section>
  )
}

/** It is a part of a page: when it is turned off meanwhile, it goes away without a word. */
export function PublicCodeCard({ client, orgId, slug }: { client: Pick<PublicCodeClient, 'call'>; orgId: string; slug: string }) {
  const { t } = useTranslation()
  const { value, isOther, error, reading, again } = useOverview(client, orgId)
  usePeriodicRefresh(again, REFRESH_MS)
  if (error !== null && publicCodeProblem(error).isOff) return null
  if (value) return <CardOf overview={value} href={checksPath(slug)} isOther={isOther} />
  return (
    <section aria-labelledby="public-code" className={`${CARD} flex flex-col gap-2.5 p-4`}>
      <h2 id="public-code" className="text-label-lg font-semibold">{t('web.publicCode.title')}</h2>
      {error === null ? <LoadingRows label={t('web.publicCode.reading')} /> : <NotRead error={error} reading={reading} onRetry={again} />}
    </section>
  )
}
