/**
 * **Removed files** (SRC-19), under the organisation's files for its Owners and Admins: each file that was deleted because
 * it was gone at its source, or for legal reasons, with when, why and by whom, and the places where its words still stand.
 * No name is kept of a file, so a row says what it was by its time, its project and its source.
 *
 * The list is read again every 5 seconds while a file is still being deleted. `#removed` leads here, from the message
 * after a deletion.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeRemoval, KnowledgeRemovalPlace, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { formatShortDateTime } from '../../settings/format'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { sizeWords } from './model'
import { placeKindKey, placesWords, removalProblem, removalReason, REMOVED_PAGE, REMOVED_REFRESH_MS } from './removal-model'

export type PlacesState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; places: readonly KnowledgeRemovalPlace[] }

export function RemovedFiles({ orgId, client }: { orgId: string; client: Pick<PlatformClient, 'call'> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [snap, list] = usePagedList<KnowledgeRemoval>(orgId, (cursor) => client.call('specs.knowledgeRemovals.list', { params: { orgId }, query: { limit: REMOVED_PAGE, ...(cursor ? { cursor } : {}) } }))
  const [open, setOpen] = useState<{ id: string; places: PlacesState } | null>(null)
  const turn = useRef(0)

  const read = useCallback(
    async (removalId: string) => {
      const mine = ++turn.current
      setOpen({ id: removalId, places: { status: 'loading' } })
      try {
        const { places } = await client.call('specs.knowledgeRemovals.get', { params: { orgId, removalId } })
        if (mine === turn.current) setOpen({ id: removalId, places: { status: 'ready', places } })
      } catch (error) {
        if (mine === turn.current) setOpen({ id: removalId, places: { status: 'error', problem: removalProblem(error) } })
      }
    },
    [client, orgId],
  )
  useEffect(() => () => void (turn.current += 1), [])

  const working = snap.items.some((r) => r.state === 'removing')
  usePeriodicRefresh(() => {
    if (working) void list.refresh()
  }, REMOVED_REFRESH_MS)

  if (snap.status === 'loading') return <SkeletonRows rows={2} label={t('specs.knowledge.removal.report.loading')} />
  if (snap.status === 'error' && snap.items.length === 0) return <SpecsProblemNotice problem={removalProblem(snap.error)} onRetry={() => void list.load()} />
  if (snap.items.length === 0) return <p className="text-label-sm text-foreground/70" data-removed-none="">{t('specs.knowledge.removal.report.none')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-removed-files="">
        {snap.items.map((removal) => (
          <RemovedFileRow
            key={removal.id}
            removal={removal}
            locale={locale}
            places={open?.id === removal.id ? open.places : null}
            onToggle={() => {
              if (open?.id !== removal.id) return void read(removal.id)
              turn.current += 1
              setOpen(null)
            }}
            onRead={() => void read(removal.id)}
          />
        ))}
      </ul>
      {snap.error !== null && <SpecsProblemNotice problem={removalProblem(snap.error)} />}
      {snap.hasMore && (
        <div>
          <SecondaryButton onClick={() => void list.loadMore()} disabled={snap.loadingMore} data-removed-more="">
            {t(snap.loadingMore ? 'specs.knowledge.loading' : 'specs.knowledge.files.more')}
          </SecondaryButton>
        </div>
      )}
      <p className="text-label-sm text-foreground/70">{t('specs.knowledge.removal.report.notLooked')}</p>
    </div>
  )
}

export interface RemovedFileRowProps {
  removal: KnowledgeRemoval
  locale: string
  /** Null while the list of places is closed. */
  places: PlacesState | null
  onToggle(): void
  onRead(): void
}

export function RemovedFileRow({ removal, locale, places, onToggle, onRead }: RemovedFileRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const number = (n: number) => formatNumber(n, { locale })
  const reason = removalReason(removal)
  const words = placesWords(removal)
  const when = formatShortDateTime(removal.askedAt, locale) ?? ''
  const about = [
    removal.askedBy ? t('specs.knowledge.removal.report.byOn', { person: removal.askedBy.name, when }) : when,
    ...(removal.project ? [removal.project.name] : []),
    ...(removal.reason === 'legal' && removal.source ? [t('specs.knowledge.source.from', { source: removal.source.name })] : []),
    ...(removal.goneAt ? [t('specs.knowledge.removal.report.goneSince', { when: formatShortDateTime(removal.goneAt, locale) ?? '' })] : []),
    t('specs.knowledge.removal.report.versions', { count: removal.versions, number: number(removal.versions), size: sizeWords(removal.bytes, locale) }),
  ]
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 text-label-sm sm:p-4" data-removed-file={removal.fileId} data-removed-reason={removal.reason} data-removed-state={removal.state}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 id={`${id}-what`} className="min-w-0 break-words text-label font-medium">
          {t(reason.key, reason.values)}
        </h3>
        {removal.state === 'removing' && <span className="inline-flex shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm">{t('specs.knowledge.removal.report.removing')}</span>}
      </div>
      <p className="break-words text-foreground/70">{about.join(' · ')}</p>
      {removal.quotesCleared > 0 && <p className="break-words">{t('specs.knowledge.removal.report.quotes', { count: removal.quotesCleared, number: number(removal.quotesCleared) })}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 break-words" data-removed-places={removal.placeCount}>
          {t(words.key, { count: words.count, number: number(words.count ?? 0) })}
        </span>
        {removal.placeCount > 0 && (
          <button
            type="button"
            className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-expanded={places !== null}
            aria-controls={`${id}-places`}
            aria-describedby={`${id}-what`}
            onClick={onToggle}
            data-removed-places-toggle=""
          >
            {t(places ? 'specs.knowledge.removal.report.hide' : 'specs.knowledge.removal.report.show')}
          </button>
        )}
      </div>
      <div id={`${id}-places`} className={places ? 'flex min-w-0 flex-col gap-2' : 'hidden'}>
        {places?.status === 'loading' && <SkeletonRows rows={2} label={t('specs.knowledge.removal.report.loadingPlaces')} />}
        {places?.status === 'error' && <SpecsProblemNotice problem={places.problem} onRetry={onRead} />}
        {places?.status === 'ready' && <Places places={places.places} locale={locale} />}
      </div>
    </li>
  )
}

function Places({ places, locale }: { places: readonly KnowledgeRemovalPlace[]; locale: string }) {
  const { t } = useTranslation()
  return (
    <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-label={t('specs.knowledge.removal.report.placesList')} data-removed-places-list="">
      {places.map((place) => {
        const kind = t(placeKindKey(place.kind))
        const facts = [
          ...(place.title ? [kind] : []),
          ...(place.projectName ? [place.projectName] : []),
          t('specs.knowledge.removal.report.chars', { count: place.chars, number: formatNumber(place.chars, { locale }) }),
          ...(place.passages > 1 ? [t('specs.knowledge.removal.report.passages', { count: place.passages, number: formatNumber(place.passages, { locale }) })] : []),
          ...(place.current ? [] : [t('specs.knowledge.removal.report.earlier')]),
          ...(place.gone ? [t('specs.knowledge.removal.report.deletedSince')] : []),
        ]
        const name = place.title ?? (place.person ? t('specs.knowledge.removal.report.chatOf', { person: place.person }) : kind)
        return (
          <li key={`${place.kind}:${place.objectId}`} className="flex min-w-0 flex-col gap-0.5 px-3 py-2" data-removed-place={place.kind} data-removed-place-gone={place.gone || undefined}>
            {place.url ? (
              <ShellLink href={place.url} className="min-w-0 self-start break-words font-medium underline underline-offset-2">
                {name}
              </ShellLink>
            ) : (
              <span className="min-w-0 break-words font-medium">{name}</span>
            )}
            <span className="break-words text-foreground/70">{facts.join(' · ')}</span>
          </li>
        )
      })}
    </ul>
  )
}
