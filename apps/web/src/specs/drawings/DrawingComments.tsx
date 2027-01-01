/**
 * The comments of a drawing (KNW-5): each one can point at a place, whose number stands in the drawing. The place is pressed in the drawing
 * while the comment is written; with the keyboard the part that has the focus is chosen with Enter. The agent reads the open ones when it
 * is asked for a change.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DRAWINGS_LIMITS, type DrawingComment, type DrawingDetail, type DrawingPlace } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { CommentMarkdown } from '../comments/markdown'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_AREA, SPECS_LINK_ACTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { pasteMarkdown } from '../markdown-paste'
import { useVersionTimes } from '../versions/parts'
import { drawingProblem } from './model'
import { takeFocus } from './take-focus'
import { useRepeatKey } from './use-drawing'

type Numbered = DrawingComment & { number: number }

export interface DrawingCommentsProps {
  client: SpecsClient
  params: { orgId: string; drawingId: string }
  drawing: DrawingDetail
  /** The version that shows. */
  version: number
  comments: readonly Numbered[]
  chosen: string | null
  /** A comment is being written. */
  writing: { place: DrawingPlace | null } | null
  isSlides: boolean
  onWrite(): void
  onStop(): void
  /** The comment is about the whole drawing again. */
  onAnyPlace(): void
  onShow(id: string): void
  reload(quiet: boolean): Promise<void>
  onSay(words: string): void
}

/** The heading of the comments: the tab Comments leads there. */
export const DRAWING_COMMENTS_ID = 'drawing-comments'

export function DrawingComments(p: DrawingCommentsProps) {
  const { t } = useTranslation()
  const { client, params, drawing, comments, chosen, writing, reload } = p
  const { busy, problem, send } = useSendOf(drawingProblem, () => void reload(true))
  const [deleting, setDeleting] = useState<Numbered | null>(null)
  const list = useRef<HTMLUListElement>(null)
  // pressed in the drawing: the comment comes into sight and takes the focus
  useEffect(() => {
    if (chosen === null) return
    const card = list.current?.querySelector<HTMLElement>(`[data-drawing-comment-id="${chosen}"]`)
    card?.scrollIntoView({ block: 'nearest' })
    if (document.activeElement?.tagName === 'IFRAME') card?.focus({ preventScroll: true })
  }, [chosen])
  const open = comments.filter((c) => c.doneAt === null)
  const done = comments.filter((c) => c.doneAt !== null)
  const setDone = (comment: Numbered, isDone: boolean) =>
    send(async () => {
      await client.call('specs.drawings.changeComment', { params: { ...params, commentId: comment.id }, body: { done: isDone } })
      await reload(true)
    })
  const cardOf = (comment: Numbered) => (
    <CommentCard
      key={comment.id}
      comment={comment}
      version={p.version}
      isSlides={p.isSlides}
      isChosen={comment.id === chosen}
      busy={busy}
      onShow={() => p.onShow(comment.id)}
      onDone={drawing.may.comment ? (isDone) => void setDone(comment, isDone) : null}
      onDelete={comment.mayDelete ? () => setDeleting(comment) : null}
    />
  )
  if (comments.length === 0 && !drawing.may.comment) return null
  return (
    <section aria-labelledby={DRAWING_COMMENTS_ID} className="drawing-part" data-drawing-comments={comments.length}>
      <h2 id={DRAWING_COMMENTS_ID} tabIndex={-1} className="text-label font-semibold">{t('specs.drawings.comments.title')}</h2>
      {writing && <CommentForm {...p} place={writing.place} />}
      <SpecsProblemNotice problem={problem} />
      {comments.length === 0 && !writing && <p className="text-label-sm text-foreground/70">{t('specs.drawings.comments.none')}</p>}
      <ul ref={list} className="flex min-w-0 flex-col gap-2 empty:hidden">
        {open.map(cardOf)}
        {done.length > 0 && (
          <li className="min-w-0">
            <details open={done.some((c) => c.id === chosen) || undefined}>
              <summary className="min-h-6 cursor-pointer text-label-sm pointer-coarse:min-h-11">{t('specs.drawings.comments.done', { count: done.length })}</summary>
              <ul className="flex min-w-0 flex-col gap-2 pt-2">{done.map(cardOf)}</ul>
            </details>
          </li>
        )}
      </ul>
      {deleting && (
        <ConfirmDialog
          name="drawing-comment-delete"
          danger
          title={t('specs.drawings.comments.deleteTitle')}
          description={<p>{t('specs.drawings.comments.deleteText')}</p>}
          confirmLabel={t('specs.drawings.comments.delete')}
          busyLabel={t('specs.drawings.deleting')}
          describe={(error) => drawingProblem(error)}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await unlessGone(client.call('specs.drawings.deleteComment', { params: { ...params, commentId: deleting.id } }))
            await reload(true)
            setDeleting(null)
          }}
        />
      )}
    </section>
  )
}

/** Where the comment is, in words. */
function usePlaceWords(isSlides: boolean): (place: DrawingPlace | null) => string {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (place) => {
    if (place === null) return t(isSlides ? 'specs.drawings.comments.allSlides' : 'specs.drawings.comments.all')
    const slide = place.slide === null ? null : formatNumber(place.slide, { locale })
    if (place.words !== '') return slide === null ? t('specs.drawings.comments.at', { words: place.words }) : t('specs.drawings.comments.atOnSlide', { words: place.words, slide })
    return slide === null ? t('specs.drawings.comments.somewhere') : t('specs.drawings.comments.onSlide', { slide })
  }
}

function CommentForm({ client, params, version, place, isSlides, onStop, onAnyPlace, reload, onSay }: DrawingCommentsProps & { place: DrawingPlace | null }) {
  const { t } = useTranslation()
  const id = useId()
  const wordsOf = usePlaceWords(isSlides)
  const [body, setBody] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const { busy, problem, send } = useSendOf(drawingProblem, () => void reload(true))
  const keyFor = useRepeatKey()
  // at first, and when a place was pressed in the drawing
  useEffect(() => takeFocus(field.current), [place])
  const post = () => {
    const text = body.trim()
    if (text === '') return field.current?.focus()
    void send(async () => {
      await client.call('specs.drawings.comment', { params, body: { version, body: text, ...(place ? { place } : {}) } }, { idempotencyKey: keyFor([version, text, place]) })
      await reload(true)
      onSay(t('specs.drawings.comments.added'))
      onStop()
    })
  }
  return (
    <form
      className="drawing-card"
      data-tone="writing"
      data-drawing-comment-form=""
      onSubmit={(event) => {
        event.preventDefault()
        post()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) {
          event.stopPropagation()
          onStop()
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          post()
        }
      }}
    >
      <label htmlFor={id} className="text-label-sm font-medium">{t('specs.drawings.comments.label')}</label>
      <p id={`${id}-place`} role="status" className="text-label-sm text-foreground/70 wrap-anywhere" data-drawing-comment-place={place ? 'place' : 'all'}>
        <bdi>{wordsOf(place)}</bdi> {place === null ? t('specs.drawings.comments.hint') : <button type="button" className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} onClick={onAnyPlace}>{t('specs.drawings.comments.noPlace')}</button>}
      </p>
      <textarea ref={field} id={id} rows={3} maxLength={DRAWINGS_LIMITS.commentChars} className={SPECS_AREA} value={body} disabled={busy} aria-describedby={`${id}-place`} onChange={(event) => setBody(event.target.value)} onPaste={pasteMarkdown} />
      <SpecsProblemNotice problem={problem} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" className="pointer-coarse:min-h-11" disabled={busy || body.trim() === ''}>{t('specs.drawings.comments.send')}</PrimaryButton>
        <SecondaryButton className="pointer-coarse:min-h-11" onClick={onStop} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

function CommentCard({ comment, version, isSlides, isChosen, busy, onShow, onDone, onDelete }: { comment: Numbered; version: number; isSlides: boolean; isChosen: boolean; busy: boolean; onShow(): void; onDone: ((isDone: boolean) => void) | null; onDelete: (() => void) | null }) {
  const { t, i18n } = useTranslation()
  const { dateTime } = useVersionTimes()
  const wordsOf = usePlaceWords(isSlides)
  const locale = i18n.language || 'en'
  const number = formatNumber(comment.number, { locale })
  const isDone = comment.doneAt !== null
  return (
    <li className="drawing-card" tabIndex={-1} data-tone={isChosen ? 'chosen' : undefined} data-drawing-comment-id={comment.id} data-drawing-comment-done={isDone ? '' : undefined}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm">
        <span className="font-semibold"><span className="drawing-number" aria-hidden="true">{number}</span> <bdi>{comment.author?.name ?? t('specs.drawings.nobody')}</bdi></span>
        <time dateTime={comment.createdAt} className="text-foreground/70">{dateTime(comment.createdAt)}</time>
      </p>
      <p className="text-label-sm text-foreground/70 wrap-anywhere">
        {comment.place ? <button type="button" className={`${SPECS_LINK_ACTION} text-start pointer-coarse:min-h-11`} onClick={onShow} data-drawing-comment-show=""><bdi>{wordsOf(comment.place)}</bdi></button> : wordsOf(null)}
        {comment.version !== version && <>{' '}{t('specs.drawings.comments.onVersion', { version: formatNumber(comment.version, { locale }) })}</>}
      </p>
      <div className="min-w-0 wrap-anywhere"><CommentMarkdown body={comment.body} mentionLabel={(name) => name} /></div>
      {isDone && <p className="text-label-sm text-foreground/70">{t('specs.drawings.comments.doneBy', { person: comment.doneBy?.name ?? t('specs.drawings.nobody'), when: dateTime(comment.doneAt!) })}</p>}
      {(onDone || onDelete) && (
        <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
          {onDone && <button type="button" className={`${SPECS_LINK_ACTION} text-label-sm pointer-coarse:min-h-11`} disabled={busy} aria-label={t(isDone ? 'specs.drawings.comments.openAgainOf' : 'specs.drawings.comments.markDoneOf', { number })} onClick={() => onDone(!isDone)} data-drawing-comment-mark="">{t(isDone ? 'specs.drawings.comments.openAgain' : 'specs.drawings.comments.markDone')}</button>}
          {onDelete && <button type="button" className={`${SPECS_LINK_ACTION} text-label-sm pointer-coarse:min-h-11`} disabled={busy} aria-label={t('specs.drawings.comments.deleteOf', { number })} onClick={onDelete} data-drawing-comment-delete="">{t('specs.drawings.comments.delete')}</button>}
        </div>
      )}
    </li>
  )
}
