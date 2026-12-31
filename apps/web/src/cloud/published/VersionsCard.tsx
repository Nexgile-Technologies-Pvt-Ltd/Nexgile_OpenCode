/** **Versions** beside a published creation (SHW-3): which one is online, the way back to another, who opened it, and when it ends. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicationDetail } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import type { AgentsProblem } from '../agents/agents-errors'
import { CARD } from '../looks'
import { dayWords, publishProblem, visitWords } from './published-model'
import type { VisitClient } from './visit'

const SHOWN = 5

export function VersionsCard({ client, orgId, detail, onDetail }: { client: VisitClient; orgId: string; detail: PublicationDetail; onDetail(detail: PublicationDetail): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { publication, versions, may } = detail
  const [going, setGoing] = useState<number | null>(null)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const [said, setSaid] = useState('')
  const [isAll, setAll] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  // The one that is online is always there
  const shown = isAll ? versions : versions.filter((one, i) => i < SHOWN || one.n === publication.version)
  const goTo = async (version: number) => {
    if (going !== null) return
    setGoing(version)
    setProblem(null)
    setSaid('')
    try {
      onDetail(await client.call('publications.update', { params: { orgId, publicationId: publication.id }, body: { revision: publication.revision, version } }))
      setSaid(t('cloud.published.said.published', { version }))
      // The button that was pressed is gone
      focusSoon(() => list.current?.querySelector<HTMLElement>(`[data-version="${version}"]`) ?? null)
    } catch (error) {
      const why = publishProblem(error)
      if (!why.silent) setProblem(why)
    } finally {
      setGoing(null)
    }
  }
  return (
    <section aria-labelledby={`${id}-title`} className={`${CARD} flex flex-col gap-2 px-5 py-4 text-label-sm`} data-versions-card="">
      <h2 id={`${id}-title`} className="text-copy font-semibold">{t('cloud.published.versions.title')}</h2>
      <ul ref={list} className="flex min-w-0 flex-col divide-y divide-border">
        {shown.map((one) => (
          <li key={one.n} tabIndex={-1} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-version={one.n}>
            <span className="min-w-0 flex-1 font-semibold tabular-nums">{one.n}</span>
            <time dateTime={one.publishedAt} title={formatDateTime(one.publishedAt, { locale })} className="text-secondary">{dayWords(one.publishedAt, locale)}</time>
            {one.n === publication.version
              ? <span className="rounded-full bg-success-tint px-2.5 py-0.5 text-caption font-medium text-success" data-version-online="">{t('cloud.published.versions.online')}</span>
              : may.change && (
                <SecondaryButton className="min-h-8 px-3 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11" disabled={going !== null} aria-label={going === one.n ? undefined : t('cloud.published.versions.backTo', { version: one.n })} onClick={() => void goTo(one.n)} data-version-back={one.n}>
                  {t(going === one.n ? 'cloud.published.publish.saving' : 'cloud.published.versions.back')}
                </SecondaryButton>
              )}
          </li>
        ))}
      </ul>
      {shown.length < versions.length && <SecondaryButton className="min-h-8 self-start px-3 text-label-sm max-sm:min-h-11" onClick={() => setAll(true)}>{t('cloud.published.versions.all', { count: versions.length })}</SecondaryButton>}
      <p className="text-secondary wrap-anywhere" data-published-visits="">{visitWords(publication, locale, t)} {t('cloud.published.ends', { date: dayWords(publication.expiresAt, locale) })}</p>
      <p role="status" className="sr-only">{said}</p>
      {problem && <p role="alert" className="text-destructive wrap-anywhere">{t(problem.key, problem.values)}</p>}
    </section>
  )
}
