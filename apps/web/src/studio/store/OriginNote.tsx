/**
 * Above a project that was made from one of the app store (#1775): that there is a newer version of it, what is new in it, and its changes
 * for this project with one press. Where both changed the same place, the person decides, and nothing is lost on the way.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { StudioSaveConflict, type StudioProject } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { codeOf, detailsOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { studioStoreEntryPath } from '../paths'
import { useStep } from '../release/parts'
import { Refused } from './parts'
import { storeProblem } from './store-words'

interface OriginProps {
  client: StudioClient
  project: StudioProject
  version: number
  /** The project has a new version. */
  onTaken(): Promise<void>
}

/** The places that both changed, when that is why nothing was taken. */
function placesOf(error: unknown): StudioSaveConflict | null {
  if (codeOf(error) !== 'conflict') return null
  const { data } = StudioSaveConflict.safeParse(detailsOf(error))
  return data?.reason === 'same_place_changed' ? data : null
}

export function OriginNote({ client, project, version, onTaken }: OriginProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const read = useCallback((signal: AbortSignal) => client.call('studio.store.origin', { params: { orgId, projectId: project.id } }, { signal }), [client, orgId, project.id])
  const { value, again } = useRead(read)
  const [isPutOff, setIsPutOff] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, storeProblem)
  const origin = value?.origin
  // Nobody misses this note when it could not be read: the project works as before
  if (!origin || 'ready' in origin || !origin.newer || isPutOff) return null
  const { entryId, number, title, newer } = origin
  const take = (conflicts: 'ask' | 'ours') => () => void run('take', async () => {
    const body = { base: version, number: newer.number, conflicts, message: t('studio.store.newer.message', { name: title, number: newer.number }).slice(0, 500) }
    await once(body, (idempotencyKey) => client.call('studio.store.take', { params: { orgId, projectId: project.id }, body }, { idempotencyKey }))
    await onTaken()
    again()
  })
  const both = placesOf(error)
  return (
    <section aria-label={t('studio.store.newer.label')} className="flex min-w-0 shrink-0 flex-col gap-2 border-b border-border bg-accent-tint px-4 py-3 text-label-sm sm:px-8" data-store-newer={newer.number}>
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
        <Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
        <div className="min-w-0 flex-1 basis-72">
          <p dir="auto" className="font-medium wrap-anywhere">{t('studio.store.newer.title', { name: written(title), number: newer.number, mine: number })}</p>
          {newer.note && <p dir="auto" className="line-clamp-3 whitespace-pre-line text-secondary wrap-anywhere">{written(newer.note)}</p>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ShellLink href={studioStoreEntryPath(slug, entryId, { from: newer.comparable ? String(number) : null })} className={LINK} data-store-newer-look="">{newer.comparable ? t('studio.store.newer.different') : t('studio.store.newer.look')}</ShellLink>
          {newer.comparable && !both && <SecondaryButton onClick={take('ask')} disabled={busy !== null} data-store-take="ask">{t('studio.store.newer.take')}</SecondaryButton>}
          <SecondaryButton onClick={() => setIsPutOff(true)} disabled={busy !== null} data-store-later="">{t('studio.store.newer.later')}</SecondaryButton>
        </div>
      </div>
      {!newer.comparable && <p className="text-secondary">{t('studio.store.refused.notKept')}</p>}
      {!both && <Refused error={error} />}
      {/* A question, and no mistake */}
      {both && (
        <Notice tone="info">
          <p>{t('studio.store.refused.samePlace')}</p>
          <ul role="list" className="mt-2 flex min-w-0 flex-col gap-1" data-store-both={both.total}>{both.conflicts.map((one, index) => <li key={index} dir="auto" className="font-mono text-label-sm wrap-anywhere">{one.file}</li>)}</ul>
          {both.total > both.conflicts.length && <p className="mt-1">{t('studio.store.place.first', { shown: formatNumber(both.conflicts.length), all: formatNumber(both.total) })}</p>}
          <SecondaryButton onClick={take('ours')} disabled={busy !== null} className="mt-3" data-store-take="ours">{t('studio.store.newer.keepOurs')}</SecondaryButton>
        </Notice>
      )}
    </section>
  )
}
