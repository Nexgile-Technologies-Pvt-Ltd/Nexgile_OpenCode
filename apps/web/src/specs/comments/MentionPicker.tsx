/**
 * Writing a comment (SPC-05 step 5): `CommentComposer` is the text box of a new thread, a reply or an edit, with
 * `MentionPicker`, the list that opens when `@` is typed: the project's members (KB-3: the organisation's members on
 * one of the organisation's own knowledge notes) whose name has a word starting with what follows the `@`. Arrow keys move in it, Enter or Tab picks (the box shows `@Name`, the body gets `@[Name](user:<id>)`), Escape closes
 * it. Ctrl+Enter (Cmd+Enter on macOS) sends. Personal data in the text is said under it before it is sent (DSI-6). The draft is kept per thread in `sessionStorage` until it is sent.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { emptyAtOnce } from '@nexgile/ui/after-sending'
import { useChosenIndex } from '@nexgile/ui/chosen-index'
import { COMMENT_LIMITS, type PlatformClient } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { MentionPeopleFrom } from '../editor/registries'
import { peopleOf } from '../areas/model'
import { loadOrgPeople } from '../org-people'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { charactersLeft, commentSince, insertMention, mentionCandidates, mentionTyped, NO_COMMENT, shownComment, writtenComment, type DraftStore, type MentionCandidate, type ShownComment } from './model'

export interface MentionPickerProps {
  id: string
  candidates: readonly MentionCandidate[]
  active: number
  onPick(person: MentionCandidate): void
}

/** The list of people to mention (a listbox the text box points at with `aria-activedescendant`). */
export function MentionPicker({ id, candidates, active, onPick }: MentionPickerProps) {
  const { t } = useTranslation()
  if (candidates.length === 0)
    return (
      <p id={id} className="rounded-md border border-border bg-background px-2 py-1 text-label-sm text-foreground/70" data-mention-picker="empty">
        {t('specs.comments.mentions.none')}
      </p>
    )
  return (
    <ul id={id} role="listbox" aria-label={t('specs.comments.mentions.label')} className="max-h-48 overflow-y-auto rounded-md border border-border bg-background py-1 text-label-sm shadow-minimal" data-mention-picker="">
      {candidates.map((p, i) => (
        <li
          key={p.userId}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          className={`cursor-pointer px-2 py-1 ${i === active ? 'bg-accent/15 font-medium' : ''}`}
          onMouseDown={(e) => {
            e.preventDefault()
            onPick(p)
          }}
          data-mention-option={p.userId}
        >
          {p.name}
        </li>
      ))}
    </ul>
  )
}

const people = new Map<string, { at: number; read: Promise<MentionCandidate[]> }>()
/** A comments panel that opens later than this after the last read reads again: a guest may have come in since (SGN-2). */
const PEOPLE_FOR_MS = 60_000

/** Who can be mentioned in the project, with the guests of a document when one is named. */
export async function projectMentionPeople(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, documentId: string | null): Promise<MentionCandidate[]> {
  const out: MentionCandidate[] = []
  let cursor: string | undefined
  do {
    const page = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(documentId ? { documentId } : {}), ...(cursor ? { cursor } : {}) } })
    for (const m of peopleOf(page)) if (m.displayName) out.push({ userId: m.userId, name: m.displayName })
    cursor = page.nextCursor ?? undefined
  } while (cursor && out.length < 2000)
  return out
}

/**
 * The people to mention (read once a minute at most for a document, or for the organisation): a project's members with the
 * guests of the document, or the organisation's members (KB-3); none for null.
 */
export function useMentionPeople(client: Pick<PlatformClient, 'call'>, orgId: string, from: MentionPeopleFrom | null): readonly MentionCandidate[] {
  const [list, setList] = useState<readonly MentionCandidate[]>([])
  const projectId = from && 'projectId' in from ? from.projectId : null
  const documentId = from && 'projectId' in from ? (from.documentId ?? null) : null
  const wholeOrg = from !== null && 'org' in from
  useEffect(() => {
    if (projectId === null && !wholeOrg) {
      setList([])
      return
    }
    let alive = true
    const key = projectId === null ? `${orgId}:org` : `${orgId}:${projectId}:${documentId ?? ''}`
    const kept = people.get(key)
    let pending = kept && Date.now() - kept.at < PEOPLE_FOR_MS ? kept.read : null
    if (!pending) {
      pending =
        projectId === null
          ? loadOrgPeople(client, orgId).then(({ people: all }) => all.flatMap((m) => (m.displayName ? [{ userId: m.userId, name: m.displayName }] : [])))
          : projectMentionPeople(client, orgId, projectId, documentId)
      people.set(key, { at: Date.now(), read: pending })
      // a failed read is tried again next time
      pending.catch(() => people.delete(key))
    }
    pending.then(
      (value) => alive && setList(value),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [client, documentId, orgId, projectId, wholeOrg])
  return list
}

export interface CommentComposerProps {
  /** The text box's accessible name. */
  label: string
  /** The send button's words. */
  sendLabel: string
  people: readonly MentionCandidate[]
  drafts: DraftStore
  draftKey: string
  /** The text it starts with when no draft is kept (an edit's body). */
  initial?: string
  busy: boolean
  mac?: boolean
  onSend(body: string): Promise<boolean>
  onCancel?: () => void
  autoFocus?: boolean
  /** The box puts its own sending here when it sends, for Retry: what stands in it then goes, and it is emptied after. */
  sendAgain?: SendAgain
}

/** Sends again from the box that sent last; null when none did, or it is gone. */
export type SendAgain = MutableRefObject<(() => void) | null>

export function CommentComposer(props: CommentComposerProps) {
  const { t } = useTranslation()
  const { drafts, draftKey } = props
  const [shown, setShown] = useState<ShownComment>(() => shownComment(drafts.get(draftKey) || props.initial || ''))
  const [caret, setCaret] = useState(0)
  const [closed, setClosed] = useState<number | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const listId = useId()
  const { text } = shown
  /** What stands in the box now, also between two drawings. */
  const newest = useRef(shown)
  /** As it is sent, kept and counted. */
  const body = useMemo(() => writtenComment(shown), [shown])
  const query = useMemo(() => mentionTyped(shown, caret), [shown, caret])
  const candidates = useMemo(() => (query ? mentionCandidates(props.people, query.query) : []), [props.people, query])
  const open = query !== null && closed !== query.start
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

  const { sendAgain } = props
  const latest = useRef<() => void>(() => undefined)
  const again = useCallback(() => latest.current(), [])
  const send = useCallback(async () => {
    if (props.busy || body.trim() === '' || left < 0) return
    if (sendAgain) sendAgain.current = again
    const sent = await props.onSend(body.trim())
    if (!sent) return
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
        maxLength={COMMENT_LIMITS.bodyChars + 200}
        onChange={(e) => update({ ...shown, text: e.target.value }, e.target.selectionStart)}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && candidates.length > 0 ? `${listId}-${active}` : undefined}
        className="w-full resize-y rounded-md border border-border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-comment-input=""
      />
      {open && <MentionPicker id={listId} candidates={candidates} active={active} onPick={pick} />}
      <PersonalDataHint text={text} onHide={(next) => update({ ...shown, text: next }, next.length)} />
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className={`text-label-sm ${left < 0 ? 'text-destructive' : 'text-foreground/65'}`} aria-live="polite" data-comment-left={left}>
          {left < 0 ? t('specs.comments.composer.over', { count: -left }) : left < 200 ? t('specs.comments.composer.left', { count: left }) : ''}
        </span>
        <span className="flex gap-1.5">
          {props.onCancel && (
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onCancel} disabled={props.busy} data-comment-cancel="">
              {t('specs.comments.composer.cancel')}
            </SecondaryButton>
          )}
          <PrimaryButton className="h-7 px-2 text-label-sm" onClick={() => void send()} disabled={props.busy || text.trim() === '' || left < 0} data-comment-send="">
            {props.sendLabel}
          </PrimaryButton>
        </span>
      </div>
    </div>
  )
}
