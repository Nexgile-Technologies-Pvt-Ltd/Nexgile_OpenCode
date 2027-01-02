/** Beside the answer (SCN-4): the weaknesses that became known since yesterday, and the lists of packages as files for others. */
import { type ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BellRing, CircleCheck, Download, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { PackageAnswer, PackageOverview } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { saveBlobAs } from '../../../settings/audit-export'
import { ShellLink } from '../../../shell/ShellLink'
import { useStep } from '../../use-step'
import { packagesPath } from '../asked'
import { CARD, LINK, Refused } from '../parts'
import type { SecurityClient } from '../use-findings'
import { severityWord } from '../words'
import type { RepositoryRow } from './use-packages'
import { ageWords, counted, namesOf, placeWords, whenWithin } from './words'
import { useDrawnEachMinute } from '../../../shell/use-now'

function Mark({ icon: Icon, look, children, name }: { icon: LucideIcon; look: string; children: ReactNode; name: string }) {
  return <span className={`inline-flex max-w-full shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-label-sm font-medium ${look}`} data-mark={name}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{children}</span>
}

export function News({ overview, slug }: { overview: PackageOverview; slug: string }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const id = useId()
  const { news, weaknesses } = overview
  return (
    <section aria-labelledby={id} className={`${CARD} flex flex-col p-4`} data-news={news.length}>
      <h2 id={id} className="text-label-lg font-semibold">{t('web.security.packages.news.title')}</h2>
      {news.length === 0 ? weaknesses.isOn && weaknesses.readAt !== null && <p className="py-2 text-label-sm text-secondary" data-no-news="">{t('web.security.packages.news.none')}</p> : (
        <ul role="list" className="flex min-w-0 flex-col">
          {news.map(({ id: number, name, severity, isMalicious, summary, repositories, toldAt }) => (
            <li key={`${number} ${name}`} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border py-2" data-news-of={number}>
              <span className="flex min-w-0 flex-1 basis-48 flex-col">
                <ShellLink href={packagesPath(slug, number)} className={`${LINK} self-start text-label wrap-anywhere`}><span dir="auto">{written(name)}</span></ShellLink>
                <span className="text-label-sm text-secondary">{[severity && severityWord(t, severity), isMalicious && t('web.security.packages.malicious'), repositories > 0 ? counted(t, 'web.security.packages.news.hits', repositories) : t('web.security.packages.news.hitsNone')].filter(Boolean).join(' · ')}</span>
                <span dir="auto" className="line-clamp-2 text-label-sm text-secondary wrap-anywhere">{written(summary)}</span>
              </span>
              {repositories === 0 ? <Mark name="not-affected" icon={CircleCheck} look="bg-success-tint text-success">{t('web.security.packages.news.notAffected')}</Mark>
                : toldAt ? <Mark name="told" icon={BellRing} look="bg-accent-tint text-accent">{t('web.security.packages.news.told', { time: whenWithin(t, toldAt) })}</Mark>
                  : <Mark name="affected" icon={TriangleAlert} look="bg-destructive-tint text-destructive">{t('web.security.packages.news.affected')}</Mark>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-label-sm text-secondary" data-database={weaknesses.isOn ? (weaknesses.problem ?? weaknesses.readAt ?? 'none') : 'off'}>{ageWords(t, weaknesses)}</p>
    </section>
  )
}

const fileNameOf = (answer: Response, otherwise: string): string => /filename="([^"]+)"/.exec(answer.headers.get('content-disposition') ?? '')?.[1] ?? otherwise
const OFFERED = 3

/** Of the repositories of the answer, else of the first ones that are there; and of all of them. */
export function Lists({ client, orgId, answer, overview, rows, onSaid }: { client: SecurityClient; orgId: string; answer: PackageAnswer | null; overview: PackageOverview; rows: readonly RepositoryRow[]; onSaid(words: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const step = useStep()
  const [withMarked, setWithMarked] = useState(false)
  const nameOf = namesOf([...(answer?.items ?? []), ...rows].map(({ repository }) => repository))
  const ofAnswer = [...new Map((answer?.items ?? []).map(({ repository, place }) => [place.id, { id: place.id, name: nameOf(repository.fullName), place: placeWords(t, place) }])).values()]
  const ofRows = rows.flatMap(({ repository, places }) => places.filter(({ readAt, kind }) => readAt !== null && kind === 'main').map((place) => ({ id: place.id, name: nameOf(repository.fullName), place: placeWords(t, place) })))
  const offered = (ofAnswer.length > 0 ? ofAnswer : ofRows).slice(0, OFFERED)
  return (
    <section aria-labelledby={id} className={`${CARD} flex flex-col gap-2 p-4`} data-lists={offered.length}>
      <h2 id={id} className="text-label-lg font-semibold">{t('web.security.packages.lists.title')}</h2>
      <p className="text-label-sm text-secondary">{t('web.security.packages.lists.about')}</p>
      {overview.read === 0 ? <p className="text-label-sm text-secondary" data-no-lists="">{t('web.security.packages.lists.none')}</p> : (
        <>
          <div className="flex min-w-0 flex-wrap gap-2">
            {offered.map(({ id: placeId, name, place }) => (
              <SecondaryButton
                key={placeId} disabled={step.busy} className="min-h-9 gap-2" data-list-of={placeId}
                onClick={() => step.run(async () => {
                  await takeFile(client, orgId, placeId, name)
                  onSaid(t('web.security.packages.lists.saved'))
                })}
              >
                <Download aria-hidden="true" className="size-4 shrink-0" /><span dir="auto" className="wrap-anywhere">{t('web.security.packages.lists.one', { repository: name, place })}</span>
              </SecondaryButton>
            ))}
            <SecondaryButton
              disabled={step.busy} className="min-h-9 gap-2" data-list-of-all=""
              onClick={() => step.run(async () => {
                const file = await client.download('security.packages.files', { params: { orgId }, query: withMarked ? { marked: 'true' } : {} })
                saveBlobAs(await file.blob(), fileNameOf(file, 'packages.zip'))
                onSaid(t('web.security.packages.lists.saved'))
              })}
            >
              <Download aria-hidden="true" className="size-4 shrink-0" />{t('web.security.packages.lists.all', { count: overview.read, number: formatNumber(overview.read) })}
            </SecondaryButton>
          </div>
          <label className="flex min-h-6 cursor-pointer items-center gap-2 self-start text-label-sm">
            <input type="checkbox" checked={withMarked} onChange={({ target }) => setWithMarked(target.checked)} className="size-4 accent-[color:var(--accent-solid)]" data-with-marked="" />{t('web.security.packages.lists.marked')}
          </label>
        </>
      )}
      <Refused error={step.error} />
    </section>
  )
}

/** The list of one version as a file. */
export async function takeFile(client: SecurityClient, orgId: string, placeId: string, name: string): Promise<void> {
  const file = await client.download('security.packages.file', { params: { orgId, placeId } })
  saveBlobAs(await file.blob(), fileNameOf(file, `${name}.cdx.json`))
}
