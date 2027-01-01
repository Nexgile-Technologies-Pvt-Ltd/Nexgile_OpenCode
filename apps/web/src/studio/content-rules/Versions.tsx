/** The versions that were signed, the newest first (SAF-1): to look at one, to take its file, and to go back to it. */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { studioContentRulesFilePath, type StudioContentRulesPage, type StudioContentRulesVersion } from '@nexgile/platform-client'
import { formatBytes, formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, MoreButton, Problem, Reading } from '../changes/parts'
import { studioContentRulesPath } from '../paths'
import { useStep } from '../release/parts'
import { useRead } from '../changes/use-read'
import type { StepProps } from './Draft'
import { Card, Refused, SMALL_BUTTON } from './parts'
import { DONE, sure } from './sure'
import { nameOr, rulesProblem } from './words'
import { useMoreAgain } from '../kept-place'

const FIRST = 5

export function FileLink({ orgId, version: { number, signed } }: { orgId: string; version: StudioContentRulesVersion }) {
  const { t } = useTranslation()
  if (!signed) return null
  return <a href={studioContentRulesFilePath({ orgId, number })} download className={LINK} data-rules-file={number}>{t('studio.contentRules.versions.file', { size: formatBytes(signed.bytes) })}</a>
}

export function Versions({ open, ...props }: StepProps & { /** The number of the one that is open. */ open: number | null }) {
  const { t } = useTranslation()
  const { client, orgId, orgSlug, page } = props
  const newest = page.newest!.version.number
  const [before, setBefore] = useState<number | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new version begins the list anew
  const read = useCallback((signal: AbortSignal) => client.call('studio.contentRules.versions', { params: { orgId }, query: before === null ? { limit: FIRST } : { before, limit: 50 } }, { signal }), [client, orgId, before, newest])
  const { value, error, reading, again } = useRead(read)
  const [all, setAll] = useState<{ versions: StudioContentRulesVersion[]; next: number | null }>({ versions: [], next: null })
  useEffect(() => {
    if (value) setAll((last) => ({ versions: before === null ? value.versions : [...last.versions, ...value.versions.filter(({ id }) => !last.versions.some((one) => one.id === id))], next: value.next }))
  }, [value, before])
  useEffect(() => setBefore(null), [newest])
  useMoreAgain('rules-versions', all.versions.length || null, all.next !== null && !reading && error === null ? () => setBefore(all.next) : null)
  return (
    <Card title={t('studio.contentRules.versions.title')} name="versions">
      {all.versions.length === 0 && (error === null ? <Reading text={t('studio.contentRules.versions.reading')} /> : <Problem error={error} onRetry={again} />)}
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {all.versions.map((version) => {
          const { id, number, signed, approved, backTo } = version
          return (
            <li key={id} className="flex min-w-0 flex-col gap-0.5 py-2 text-label-sm" data-rules-version={number}>
              <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                {open === number
                  ? <span className="font-semibold" aria-current="page">{t('studio.contentRules.versions.name', { number })}</span>
                  : <ShellLink href={studioContentRulesPath(orgSlug, { version: number === newest ? null : String(number) })} className={LINK} data-rules-open={number}>{t('studio.contentRules.versions.name', { number })}</ShellLink>}
                {number === newest && <span className="text-secondary">{t('studio.contentRules.versions.newest')}</span>}
              </p>
              <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.contentRules.versions.line', { name: nameOr(t, approved?.by ?? null), time: formatDateTime(signed!.at) })}{backTo !== null && ` ${t('studio.contentRules.draft.back', { number: backTo })}`}</p>
            </li>
          )
        })}
      </ul>
      {all.next !== null && <MoreButton reading={reading} onMore={() => setBefore(all.next)} className={`${SMALL_BUTTON} self-start`}>{t('studio.contentRules.versions.more')}</MoreButton>}
    </Card>
  )
}

/** Going back makes a new draft with the old content. What somebody has begun would be in its way, so it goes first, and the person says so. */
export function GoBack({ client, orgId, page, to, onDone, onRefused }: StepProps & { to: number }) {
  const { t } = useTranslation()
  const [isAsked, setAsked] = useState(false)
  const { busy, error, run } = useStep(onRefused, rulesProblem)
  const { draft, newest } = page
  if (!page.mayWrite || page.isPersonal || newest?.version.number === to) return null
  const begun = draft?.version ?? null
  if (begun && begun.state !== 'draft') return <p className="text-label-sm text-secondary" data-rules-back-later="">{t('studio.contentRules.back.later', { number: begun.number })}</p>
  const go = () => run('back', async () => {
    const seen = begun && { id: begun.id, revision: begun.revision }
    if (seen) await sure(client, orgId, () => client.call('studio.contentRules.discard', { params: { orgId }, body: seen }), DONE.discard(seen.id))
    const next: StudioContentRulesPage = await sure(client, orgId, () => client.call('studio.contentRules.goBack', { params: { orgId }, body: { to } }), DONE.goBack(to))
    setAsked(false)
    onDone(next, t('studio.contentRules.done.back', { number: next.draft!.version.number, to }))
  })
  const press = <PrimaryButton onClick={() => void go()} disabled={busy !== null} data-rules-back={to}>{t('studio.contentRules.back.press', { number: to })}</PrimaryButton>
  if (!begun) return <div className="flex min-w-0 flex-col items-start gap-2">{press}<Refused error={error} /></div>
  return (
    <>
      <PrimaryButton onClick={() => setAsked(true)} data-rules-back={to}>{t('studio.contentRules.back.press', { number: to })}</PrimaryButton>
      {isAsked && (
        <SettingsDialog
          name="rules-back" title={t('studio.contentRules.back.press', { number: to })} description={<p dir="auto" className="wrap-anywhere">{t('studio.contentRules.back.instead', { number: begun.number, name: nameOr(t, begun.changed.by) })}</p>} busy={busy !== null} onClose={() => setAsked(false)}
          actions={<><SecondaryButton onClick={() => setAsked(false)} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton onClick={() => void go()} disabled={busy !== null} data-rules-back-now="">{t('studio.contentRules.back.now')}</PrimaryButton></>}
        >
          <Refused error={error} />
        </SettingsDialog>
      )}
    </>
  )
}
