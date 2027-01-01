/**
 * Above a project that was made from one of the app store (#1775): that there is a newer version of it, what is new in it, and its changes
 * for this project with one press. Where both changed the same place, the person decides, and nothing is lost on the way.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleSlash, Sparkles } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioProject, StudioProjectOrigin } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { placesOf } from '../changes/both'
import { BothChanged, type BothSides } from '../changes/BothChanged'
import { LINK } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { studioGivenPath, studioStoreEntryPath } from '../paths'
import { useStep } from '../release/parts'
import { isUnanswered } from '../studio-errors'
import { Refused } from './parts'
import { storeProblem } from './store-words'

interface OriginProps {
  client: StudioClient
  project: StudioProject
  version: number
  /** The project has a new version. */
  onTaken(): Promise<void>
}

type Ended = NonNullable<Extract<StudioProjectOrigin['origin'], { givenId: string }>['ended']>

/** Nobody gives it any more (LIB-4). The project is the person's own and stays; they should know why. */
function EndedNote({ title, maker, ended: { by, at, reason } }: { title: string | null; maker: string | null; ended: Ended }) {
  const { t } = useTranslation()
  const what = title === null ? t('studio.gift.origin.gone') : by === 'nexgile' ? t('studio.gift.origin.nexgile', { title: written(title), date: at ? formatDate(at) : '' }) : t('studio.gift.origin.maker', { title: written(title), name: written(maker ?? ''), date: at ? formatDate(at) : '' })
  return (
    <section aria-label={t('studio.gift.origin.label')} className="flex min-w-0 shrink-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-border bg-sunken px-4 py-3 text-label-sm sm:px-8" data-origin-ended={by}>
      <CircleSlash aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
      <div className="min-w-0 flex-1 basis-72">
        <p dir="auto" className="font-medium wrap-anywhere">{what}</p>
        {reason && <p dir="auto" className="whitespace-pre-line wrap-anywhere" data-origin-reason="">{written(reason)}</p>}
        <p className="text-secondary">{t('studio.gift.origin.stays')}</p>
      </div>
    </section>
  )
}

const SIDES: BothSides = [['theirs', 'studio.store.place.ours'], ['mine', 'studio.store.place.newer']]

export function OriginNote({ client, project, version, onTaken }: OriginProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const read = useCallback((signal: AbortSignal) => client.call('studio.store.origin', { params: { orgId, projectId: project.id } }, { signal }), [client, orgId, project.id])
  const { value, again } = useRead(read)
  const [isPutOff, setIsPutOff] = useState(false)
  const once = useOnce()
  const { busy, error, run, isDone } = useStep(undefined, storeProblem)
  const origin = value?.origin
  // what was said about one version is not about the next one
  const waits = (origin && 'newer' in origin && origin.newer?.number) || null
  useEffect(isDone, [isDone, waits])
  // Nobody misses this note when it could not be read: the project works as before
  if (!origin || 'ready' in origin || isPutOff) return null
  const { number, newer } = origin
  if ('givenId' in origin && origin.ended) return <EndedNote title={origin.title} maker={origin.maker} ended={origin.ended} />
  if (!newer) return null
  const title = origin.title ?? project.title
  const from = newer.comparable ? String(number) : null
  const look = 'givenId' in origin ? studioGivenPath(slug, origin.givenId, { from }) : studioStoreEntryPath(slug, origin.entryId, { from })
  const take = (conflicts: 'ask' | 'ours') => () => void run('take', async () => {
    const body = { base: version, number: newer.number, conflicts, message: startOf(t('studio.store.newer.message', { name: title, number: newer.number }), 500) }
    const renew = async () => {
      await onTaken()
      again()
    }
    try {
      await once(body, (idempotencyKey) => client.call('studio.store.take', { params: { orgId, projectId: project.id }, body }, { idempotencyKey }))
    } catch (caught) {
      // the project may have it: then this note goes
      if (isUnanswered(caught)) await renew()
      throw caught
    }
    await renew()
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
          <ShellLink href={look} className={LINK} data-store-newer-look="">{newer.comparable ? t('studio.store.newer.different') : t('studio.store.newer.look')}</ShellLink>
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
          <ul role="list" className="mt-2 flex max-h-96 min-w-0 flex-col gap-3 overflow-y-auto" data-store-both={both.total}>
            {both.conflicts.map((one, index) => (
              <li key={index} className="flex min-w-0 flex-col gap-1">
                <p dir="ltr" className="font-mono text-label-sm font-semibold wrap-anywhere">{one.file}</p>
                <ul role="list"><BothChanged conflict={one} sides={SIDES} /></ul>
              </li>
            ))}
          </ul>
          {both.total > both.conflicts.length && <p className="mt-1">{t('studio.store.place.first', { shown: formatNumber(both.conflicts.length), all: formatNumber(both.total) })}</p>}
          <SecondaryButton onClick={take('ours')} disabled={busy !== null} className="mt-3" data-store-take="ours">{t('studio.store.newer.keepOurs')}</SecondaryButton>
        </Notice>
      )}
    </section>
  )
}
