/**
 * One comment that a person writes (PRQ-5), under the lines that it is about, or in the conversation that it answers. Its words are stored while they are
 * typed. **Keep** only folds the field: the comment goes to the Git host with the whole review.
 */
import { memo, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { PULL_REQUEST_REVIEW_LIMITS } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { initialsOf } from '../../../initials'
import { SecondaryButton } from '../../../pages/page-parts'
import { CARD, FIELD, LINK } from '../../looks'
import { useStep } from '../../use-step'
import { Marks } from '../Marks'
import { Pill } from '../parts'
import { nameOf } from '../words'
import { isUnsavedText, type OwnReviewStore, type Text } from './own-review'
import { RepairButton, RepairLine, type StartRepair } from './Repair'
import { besideWord, writingRefusal } from './words'

/** As many rows as the words need, within reason. */
export const rowsOf = (text: string, least: number): number => Math.min(14, Math.max(least, text.split('\n').reduce((sum, line) => sum + 1 + Math.floor(line.length / 90), 0)))

/** How far the words are on their way to the platform. Said aloud only when something is wrong. */
export function Stored({ text, host, whenStored }: { text: Text; host: string; whenStored: string }) {
  const { t } = useTranslation()
  // it waits for the person to say which words stay
  if (text.other) return null
  const isUnsaved = isUnsavedText(text)
  const refusal = text.error === null ? null : writingRefusal(text.error, host)
  if (refusal && isUnsaved) return <span role="alert" className="min-w-0 text-label-sm wrap-anywhere text-destructive" data-not-stored="">{t('web.pullRequests.write.notStored')} {!refusal.silent && t(refusal.key, refusal.values)}</span>
  return <span className="text-label-sm text-secondary" data-stored={isUnsaved || text.isSaving ? 'no' : 'yes'}>{isUnsaved || text.isSaving ? t('web.pullRequests.write.storing') : whenStored}</span>
}

/** Another tab stored other words, or the comment is gone there. */
export function Other({ store, text }: { store: OwnReviewStore; text: Text }) {
  const { t } = useTranslation()
  if (!text.other) return null
  const { body } = text.other
  return (
    <div role="alert" className="flex min-w-0 flex-col gap-2 rounded-md bg-fill-hover px-3 py-2 text-label-sm" data-other={body === null ? 'gone' : 'words'}>
      <p>{t(body === null ? 'web.pullRequests.write.otherGone' : 'web.pullRequests.write.otherWords')}</p>
      {body !== null && <p dir="auto" className="max-h-40 overflow-y-auto whitespace-pre-wrap wrap-anywhere text-secondary">{body.trim() === '' ? t('web.pullRequests.write.otherEmpty') : written(body)}</p>}
      <p className="flex flex-wrap gap-2">
        <SecondaryButton className="min-h-9 max-sm:min-h-11" onClick={() => store.settle(text.id, 'mine')} data-take-mine="">{t(body === null ? 'web.pullRequests.write.asNew' : 'web.pullRequests.write.takeMine')}</SecondaryButton>
        <SecondaryButton className="min-h-9 max-sm:min-h-11" onClick={() => store.settle(text.id, 'other')} data-take-other="">{t(body === null ? 'web.pullRequests.write.throwAway' : 'web.pullRequests.write.takeOther')}</SecondaryButton>
      </p>
    </div>
  )
}

export interface DraftCardProps {
  store: OwnReviewStore
  id: string
  /** Of the person who writes. */
  name: string
  host: string
  /** Left out where this person starts no agents. */
  startRepair: StartRepair | null
  /** The focus goes back to where they were. */
  onLeave?: ((text: Text) => void) | undefined
}

export const DraftCard = memo(function DraftCard({ store, id, name, host, startRepair, onLeave }: DraftCardProps) {
  const { t } = useTranslation()
  const label = useId()
  const [textNow, isLockedNow] = [() => store.text(id), () => store.now().isLocked]
  const text = useSyncExternalStore(store.subscribe, textNow, textNow)
  const isLocked = useSyncExternalStore(store.subscribe, isLockedNow, isLockedNow)
  const card = useRef<HTMLLIElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [isAsking, setAsking] = useState(false)
  const { busy, error, run } = useStep()
  const isOpen = text?.isOpen ?? false
  // somebody pressed Comment or Change: they write at once
  useEffect(() => {
    const at = field.current
    if (!isOpen || !at) return
    at.focus({ preventScroll: true })
    at.setSelectionRange(at.value.length, at.value.length)
    // with the buttons under it
    card.current?.scrollIntoView({ block: 'nearest' })
  }, [isOpen])
  if (!text) return null
  const { known, at, body } = text
  const place = known?.place ?? known?.marked ?? (at && 'place' in at ? at.place : null)
  const isReply = known ? known.replyTo !== null : at !== null && 'replyTo' in at
  const isLost = known?.isLost ?? false
  const title = isLost && place ? t('web.pullRequests.write.lost', { place: `${written(place.path)}:${place.from}` }) : isReply || !place ? t('web.pullRequests.write.answer') : besideWord(t, place)
  const isBlank = body.trim() === ''
  const leave = () => {
    store.close(id)
    onLeave?.(text)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
      event.preventDefault()
      event.stopPropagation()
      leave()
    }
  }
  const remove = () => run(async () => {
    await store.remove(id)
    onLeave?.(text)
  })
  const stay = () => {
    setAsking(false)
    focusSoon(() => card.current?.querySelector<HTMLElement>('[data-delete]'))
  }
  const refusal = error === null ? null : writingRefusal(error, host)
  const button = 'min-h-9 max-sm:min-h-11'
  return (
    <li ref={card} className={`${CARD} flex scroll-my-3 list-none flex-col gap-2 p-3 font-sans`} aria-labelledby={label} onKeyDown={(event) => { if (isAsking && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stay() } }} data-draft={id} data-lost={isLost ? '' : undefined} data-at-once="">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden="true" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-info-tint text-label-sm font-semibold text-info">{initialsOf(name)}</span>
        <p id={label} className="min-w-0 flex-1 text-label font-semibold wrap-anywhere">{title}</p>
        <Pill tone="waits" name="draft">{t('web.pullRequests.write.draft')}</Pill>
      </div>
      {isLost && <p className="text-label-sm text-secondary" data-lost-lines="">{t('web.pullRequests.write.lostAbout')}</p>}
      {known?.words && <p className="text-label-sm wrap-anywhere text-destructive" data-host-words="">{t('web.pullRequests.write.host', { host, words: written(known.words) })}</p>}
      {isOpen
        ? (
          <textarea
            ref={field} aria-labelledby={label} dir="auto" rows={rowsOf(body, 2)} maxLength={PULL_REQUEST_REVIEW_LIMITS.bodyChars} value={body} readOnly={isLocked} onChange={({ target }) => store.type(id, target.value)} onKeyDown={onKeyDown}
            placeholder={t('web.pullRequests.write.placeholder')} aria-keyshortcuts="Control+Enter" className={`${FIELD} w-full py-1.5`} data-keeps-itself="" data-comment-field=""
          />
        )
        : <div className="px-1" data-draft-body=""><Marks text={body} /></div>}
      <Other store={store} text={text} />
      <RepairLine repair={known?.repair ?? null} />
      <div role="group" aria-labelledby={label} className="flex min-w-0 flex-wrap items-center gap-2">
        {isAsking
          ? (
            <>
              <span className="text-label-sm">{t('web.pullRequests.write.deleteSure')}</span>
              <SecondaryButton autoFocus className={button} disabled={busy} onClick={remove} data-delete-yes="">{t('web.pullRequests.write.delete')}</SecondaryButton>
              <SecondaryButton className={button} disabled={busy} onClick={stay} data-delete-no="">{t('web.pullRequests.write.deleteNo')}</SecondaryButton>
            </>
          )
          : !isLocked && (
            <>
              {isOpen
                ? <SecondaryButton className={button} disabled={isBlank} onClick={leave} data-keep="">{t('web.pullRequests.write.keep')}</SecondaryButton>
                : <SecondaryButton className={button} onClick={() => store.open(id)} data-change="">{t('web.pullRequests.write.change')}</SecondaryButton>}
              {isLost && (
                <SecondaryButton
                  className={button} disabled={busy} data-into-review=""
                  onClick={() => run(async () => {
                    await store.moveIntoReview(id, place ? `${place.path}:${place.from}` : '')
                    onLeave?.(text)
                  })}
                >
                  {t('web.pullRequests.write.intoReview')}
                </SecondaryButton>
              )}
              {startRepair && !isBlank && !isLost && <RepairButton about={{ kind: 'draft', draftId: id }} repair={known?.repair ?? null} host={host} start={startRepair} before={() => store.store()} />}
              <button type="button" className={`${LINK} min-h-9 px-1 max-sm:min-h-11`} disabled={busy} onClick={() => (isBlank ? remove() : setAsking(true))} data-delete="">{t('web.pullRequests.write.delete')}</button>
            </>
          )}
        <span className="ms-auto min-w-0 text-end"><Stored text={text} host={host} whenStored={t('web.pullRequests.write.withReview')} /></span>
      </div>
      {refusal && !refusal.silent && <p role="alert" className="text-label-sm text-destructive" data-draft-refused="">{t(refusal.key, refusal.values)}</p>}
    </li>
  )
})
/** Names lines of a file in short, for a list of comments. */
export const shortPlace = (path: string, from: number): string => `${nameOf(path.split('/').at(-1) ?? path)}:${from}`
