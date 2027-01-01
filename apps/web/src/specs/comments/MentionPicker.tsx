/**
 * Writing a comment (SPC-05 step 5): `CommentComposer` is the text box of a new thread, a reply or an edit, with
 * `MentionPicker`, the list that opens when `@` is typed: the project's members (KB-3: the organisation's members on
 * one of the organisation's own knowledge notes) whose name has a word starting with what follows the `@`. Arrow keys move in it, Enter or Tab picks (the box shows `@Name`, the body gets `@[Name](user:<id>)`), Escape closes
 * it. RVW-6: where the agent can be asked, `@agent` is the first of them. Ctrl+Enter (Cmd+Enter on macOS) sends. Personal data in the text is said under it before it is sent (DSI-6). The draft is kept per thread in `sessionStorage` until it is sent.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { emptyAtOnce } from '@nexgile/ui/after-sending'
import { useChosenIndex } from '@nexgile/ui/chosen-index'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useChoiceInSight } from '@nexgile/ui/use-list-room'
import { COMMENT_LIMITS } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { pasteMarkdown } from '../markdown-paste'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { asksAgent } from './ask-agent'
import { COMMENT_BUTTON } from './buttons'
import { AGENT, appendMention, charactersLeft, commentSince, insertMention, isAgentTyped, mentionCandidates, MENTIONS_SHOWN, mentionTyped, NO_COMMENT, shownComment, writtenComment, type DraftStore, type MentionCandidate, type ShownComment } from './model'

export interface MentionPickerProps {
  id: string
  candidates: readonly MentionCandidate[]
  active: number
  /** More people match than are listed. */
  hasMore?: boolean
  onPick(person: MentionCandidate): void
}

/** The list of people to mention (a listbox the text box points at with `aria-activedescendant`). */
export function MentionPicker({ id, candidates, active, hasMore = false, onPick }: MentionPickerProps) {
  const { t } = useTranslation()
  const box = useRef<HTMLUListElement>(null)
  useChoiceInSight(box, active)
  if (candidates.length === 0)
    return (
      <p id={id} className="rounded-md border border-border bg-background px-2 py-1 text-label-sm text-foreground/70" data-mention-picker="empty">
        {t('specs.comments.mentions.none')}
      </p>
    )
  const list = (
    <ul ref={box} id={id} role="listbox" aria-label={t('specs.comments.mentions.label')} className="max-h-48 overflow-y-auto rounded-md border border-border bg-background py-1 text-label-sm shadow-minimal" data-mention-picker="">
      {candidates.map((p, i) => (
        <li
          key={p.userId}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          className={`cursor-pointer px-2 py-1 ${i === active ? 'bg-accent/15 font-medium' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(p)}
          data-mention-option={p.userId}
        >
          {p === AGENT ? (
            <span className="flex flex-wrap items-baseline gap-x-1.5">
              <Sparkles aria-hidden="true" className="size-3.5 shrink-0 self-center text-accent" />
              {p.name}
              <span className="font-normal text-foreground/70">{t('specs.comments.askAgent.mentionHint')}</span>
            </span>
          ) : (
            p.name
          )}
        </li>
      ))}
    </ul>
  )
  return (
    <>
      {list}
      {hasMore && <p className="px-2 text-label-sm text-foreground/70" data-mention-more="">{t('specs.comments.mentions.more')}</p>}
    </>
  )
}

export interface CommentComposerProps {
  /** The text box's accessible name. */
  label: string
  /** The send button's words. */
  sendLabel: string
  people: readonly MentionCandidate[]
  /** The letters behind an "@", for who asks the server for `people`. */
  onMention?(query: string): void
  drafts: DraftStore
  draftKey: string
  /** The text it starts with when no draft is kept (an edit's body). */
  initial?: string
  busy: boolean
  mac?: boolean
  onSend(body: string): Promise<boolean>
  onCancel?: () => void
  autoFocus?: boolean
  /** Where the caret stands when the box opens, such as behind an `@` that waits for its name. The beginning without it. */
  caretAt?: number
  /** The box puts its own sending here when it sends, for Retry: what stands in it then goes, and it is emptied after. */
  sendAgain?: SendAgain
  /** The box puts its own mentioning here, for a button beside it that names somebody. */
  mentionHere?: MentionHere
  /** RVW-6: `@agent` asks the agent. */
  hasAgent?: boolean
  /** Stands behind the send button. */
  beside?: ReactNode
}

/** Sends again from the box that sent last; null when none did, or it is gone. */
export type SendAgain = MutableRefObject<(() => void) | null>

/** Writes a mention of a person at the end of the box, and puts the caret behind it. */
export type MentionHere = MutableRefObject<((person: MentionCandidate) => void) | null>

export function CommentComposer(props: CommentComposerProps) {
  const { t } = useTranslation()
  const { drafts, draftKey } = props
  const [shown, setShown] = useState<ShownComment>(() => shownComment(drafts.get(draftKey) || props.initial || ''))
  const [caret, setCaret] = useState(props.caretAt ?? 0)
  const [closed, setClosed] = useState<number | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const listId = useId()
  const { text } = shown
  /** What stands in the box now, also between two drawings. */
  const newest = useRef(shown)
  /** As it is sent, kept and counted. */
  const body = useMemo(() => writtenComment(shown), [shown])
  const query = useMemo(() => mentionTyped(shown, caret), [shown, caret])
  const hasAgent = props.hasAgent === true
  const matching = useMemo(() => (query ? mentionCandidates(props.people, query.query, MENTIONS_SHOWN + 1) : []), [props.people, query])
  const candidates = useMemo(() => [...(hasAgent && query && isAgentTyped(query.query) ? [AGENT] : []), ...matching.slice(0, MENTIONS_SHOWN)], [hasAgent, matching, query])
  // behind "@agent" the comment goes on
  const isPastAgent = hasAgent && candidates.length === 0 && query !== null && asksAgent(`@${query.query}`)
  const open = query !== null && closed !== query.start && !isPastAgent
  const { onMention } = props
  const asked = open ? query.query : null
  useEffect(() => {
    if (asked !== null) onMention?.(asked)
  }, [asked, onMention])
  const [chosen, choose] = useChosenIndex(query?.query)
  const active = chosen < candidates.length ? chosen : 0
  const left = charactersLeft(body)

  const update = useCallback(
    (next: ShownComment, at: number) => {
      newest.current = next
      setShown(next)
      setCaret(at)
      const written = writtenComment(next)
      drafts.set(draftKey, written === props.initial ? '' : written)
    },
    [draftKey, drafts, props.initial],
  )

  // the same words went from the tab that this one was copied from; an edit closes there and here with what was stored
  const isEdit = props.initial !== undefined
  useEffect(() => {
    if (isEdit) return
    return drafts.onSent?.((sent) => {
      if (sent.key === draftKey && sent.text === writtenComment(newest.current)) update(NO_COMMENT, 0)
    })
  }, [draftKey, drafts, isEdit, update])

  // before it takes the focus, which leaves the caret where it is
  const [opensAt] = useState(props.caretAt)
  useLayoutEffect(() => {
    if (opensAt !== undefined) box.current?.setSelectionRange(opensAt, opensAt)
  }, [opensAt])

  // it may be drawn in a tab that is not shown yet, where nothing takes the focus
  const wantsFocus = props.autoFocus === true
  useEffect(() => {
    if (wantsFocus && document.activeElement !== box.current) focusSoon(() => box.current)
  }, [wantsFocus])

  // after a pick the caret goes behind the name, with the render that shows it: a key pressed next finds it there
  const caretTo = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (caretTo.current === null) return
    box.current?.focus()
    box.current?.setSelectionRange(caretTo.current, caretTo.current)
    caretTo.current = null
  })

  const pick = useCallback(
    (person: MentionCandidate) => {
      if (!query) return
      const { caret: after, ...next } = insertMention(shown, query.start, caret, person)
      update(next, after)
      caretTo.current = after
    },
    [caret, query, shown, update],
  )

  const { mentionHere } = props
  useEffect(() => {
    if (!mentionHere) return
    mentionHere.current = (person) => {
      const next = appendMention(newest.current, person)
      update(next, next.text.length)
      caretTo.current = next.text.length
    }
    return () => {
      mentionHere.current = null
    }
  }, [mentionHere, update])

  const { sendAgain } = props
  const latest = useRef<() => void>(() => undefined)
  const again = useCallback(() => latest.current(), [])
  const send = useCallback(async () => {
    if (props.busy || body.trim() === '' || left < 0) return
    if (sendAgain) sendAgain.current = again
    const sent = await props.onSend(body.trim())
    if (!sent) return
    drafts.sent?.(draftKey, body)
    // the next comment may be begun by now; an edit closes with the answer
    const next = props.initial === undefined ? commentSince(shown, newest.current) : NO_COMMENT
    emptyAtOnce(() => update(next, next.text.length))
    drafts.set(draftKey, writtenComment(next))
  }, [again, body, draftKey, drafts, left, props, sendAgain, shown, update])
  useEffect(() => {
    latest.current = () => void send()
  }, [send])
  useEffect(
    () => () => {
      if (sendAgain?.current === again) sendAgain.current = null
    },
    [again, sendAgain],
  )

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open && candidates.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        choose((active + (e.key === 'ArrowDown' ? 1 : candidates.length - 1)) % candidates.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pick(candidates[active]!)
        return
      }
    }
    if (open && e.key === 'Escape') {
      e.preventDefault()
      setClosed(query!.start)
      return
    }
    if (e.key === 'Enter' && (props.mac ? e.metaKey : e.ctrlKey)) {
      e.preventDefault()
      void send()
    }
  }

  return (
    <div className="flex flex-col gap-1" data-comment-composer="">
      <textarea
        ref={box}
        aria-label={props.label}
        value={text}
        rows={3}
        autoFocus={props.autoFocus}
        data-wants-focus={wantsFocus ? '' : undefined}
        maxLength={COMMENT_LIMITS.bodyChars + 200}
        onChange={(e) => update({ ...shown, text: e.target.value }, e.target.selectionStart)}
        onPaste={pasteMarkdown}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && candidates.length > 0 ? `${listId}-${active}` : undefined}
        className="w-full resize-y rounded-md border border-border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-comment-input=""
        data-keeps-itself="page"
      />
      {open && <MentionPicker id={listId} candidates={candidates} active={active} hasMore={matching.length > MENTIONS_SHOWN} onPick={pick} />}
      <PersonalDataHint text={text} onHide={(next) => update({ ...shown, text: next }, next.length)} />
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className={`text-label-sm ${left < 0 ? 'text-destructive' : 'text-foreground/65'}`} aria-live="polite" data-comment-left={left}>
          {left < 0 ? t('specs.comments.composer.over', { count: -left }) : left < 200 ? t('specs.comments.composer.left', { count: left }) : ''}
        </span>
        <span className="flex flex-wrap gap-1.5">
          {props.onCancel && (
            <SecondaryButton className={COMMENT_BUTTON} onClick={props.onCancel} disabled={props.busy} data-comment-cancel="">
              {t('specs.comments.composer.cancel')}
            </SecondaryButton>
          )}
          <PrimaryButton className={COMMENT_BUTTON} onClick={() => void send()} disabled={props.busy || text.trim() === '' || left < 0} data-comment-send="">
            {props.sendLabel}
          </PrimaryButton>
          {props.beside}
        </span>
      </div>
    </div>
  )
}
