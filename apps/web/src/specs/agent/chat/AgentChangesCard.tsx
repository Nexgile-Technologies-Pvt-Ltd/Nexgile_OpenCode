/**
 * LIV-5: the documents that the agent changed, on the new screens: "3 documents changed", and in each line the document, "+3 −1" and
 * how it stands: being written, waits for you, all decided. It fills while the agent works, and a line opens the document at its
 * first change. `AgentChangesBox.tsx` is the box of the screens before.
 *
 * - The numbers of the open document are those of its text and its review bar (`open-review.ts`), the others the server's, read again
 *   when the agent wrote something, when an answer ends and when somebody decides.
 * - Accept all and Reject all, for every document, stand in the menu and ask once (`everywhere.tsx`). What came of it is said below,
 *   with Undo. One document is decided in its review bar.
 * - Who may not decide sees the same and who can.
 */
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentChatChangedDocument, AgentChatChanges } from '@nexgile/platform-client'
import { Circle, CircleCheck, CircleMinus, MessageSquare, type LucideIcon } from 'lucide-react'
import { useSession } from '../../../shell/session'
import { MoreMenu, type PageBarGroup } from '../../components/PageBar'
import { ShellLink } from '../../components/parts'
import { changedDocumentName } from '../../suggestions/dock-model'
import { useEverywhere } from '../../suggestions/everywhere'
import { goThrough, useOpenReview } from '../../suggestions/open-review'
import { undoDecision, undoWords } from '../../suggestions/undo-decision'
import { undoStackFor, useDecided } from '../../suggestions/undo-stack'
import type { ChatPlace } from './answer'
import { plainClick } from './answer-changes'
import { changedDocumentHref, outcomeWords, withOpenDocument, type ChangesClient } from './changes'
import { useChatChanges } from './changes-live'
import { GoesOn, PRESSED } from './TodoCard'
import type { WrittenDocument } from './written-documents'

/** How a document stands. `none`: nothing waits and nothing was decided (all taken back, or only comments). */
export type DocumentState = 'writing' | 'waits' | 'decided' | 'commented' | 'none'

export function documentState(d: Pick<AgentChatChangedDocument, 'documentId' | 'suggestions' | 'comments'>, writing: ReadonlySet<string>): DocumentState {
  if (writing.has(d.documentId)) return 'writing'
  if (d.suggestions.pending > 0) return 'waits'
  if (d.suggestions.accepted + d.suggestions.rejected > 0) return 'decided'
  return d.comments > 0 ? 'commented' : 'none'
}

const LOOKS: Readonly<Record<Exclude<DocumentState, 'writing'>, { icon: LucideIcon; mark: string }>> = {
  waits: { icon: Circle, mark: 'text-foreground/65' },
  decided: { icon: CircleCheck, mark: 'text-success' },
  commented: { icon: MessageSquare, mark: 'text-foreground/65' },
  none: { icon: CircleMinus, mark: 'text-foreground/65' },
}
const STATE_WORDS: Readonly<Record<DocumentState | 'waitsForOthers', string>> = {
  writing: 'specs.agent.chat.changed.state.writing',
  waits: 'specs.agent.chat.changed.state.waits',
  waitsForOthers: 'specs.agent.chat.changed.state.waitsForOthers',
  decided: 'specs.agent.chat.changed.state.decided',
  commented: 'specs.agent.chat.changed.state.commented',
  none: 'specs.agent.chat.changed.state.none',
}

interface Line {
  documentId: string
  name: string
  /** Its spec and part in full, where the name is short. */
  full: string
  href: string | null
  state: DocumentState
  adds: number
  takes: number
  comments: number
  isLocked: boolean
}

/** The lines of the box: the documents that changed, then those whose first change is being written. */
export function linesOf(changes: AgentChatChanges | null, writing: readonly WrittenDocument[], place: ChatPlace | null, name: (d: Pick<AgentChatChangedDocument, 'specName' | 'title' | 'kind'>) => string): Line[] {
  const now = new Set(writing.map((d) => d.id))
  const full = (d: Pick<AgentChatChangedDocument, 'specName' | 'title'>) => (d.specName ? `${d.specName} › ${d.title}` : d.title)
  const lines: Line[] = (changes?.documents ?? []).map((d) => ({
    documentId: d.documentId,
    name: name(d),
    full: full(d),
    href: changedDocumentHref(d, place, changes!.chatId),
    state: documentState(d, now),
    adds: d.adds,
    takes: d.takes,
    comments: d.comments,
    isLocked: d.locked,
  }))
  const known = new Set(lines.map((line) => line.documentId))
  for (const d of writing) {
    if (known.has(d.id)) continue
    const document = { specName: d.specName, title: d.title, kind: d.documentKind as AgentChatChangedDocument['kind'] }
    lines.push({ documentId: d.id, name: name(document), full: full(document), href: null, state: 'writing', adds: 0, takes: 0, comments: 0, isLocked: false })
  }
  return lines
}

function DocumentLine({ line, whoDecides, onFollow }: { line: Line; whoDecides: boolean; onFollow?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const state = t(STATE_WORDS[line.state === 'waits' && whoDecides ? 'waitsForOthers' : line.state])
  const { icon: Icon, mark } = line.state === 'writing' ? { icon: null, mark: '' } : LOOKS[line.state]
  const counts = [
    line.adds > 0 && t('specs.agent.chat.changed.adds', { count: line.adds }),
    line.takes > 0 && t('specs.agent.chat.changed.takes', { count: line.takes }),
    line.comments > 0 && t('specs.agent.chat.changed.comments', { count: line.comments }),
  ].filter(Boolean)
  const words = (
    <>
      <span className="flex h-[1.5em] shrink-0 items-center">{Icon ? <Icon aria-hidden="true" className={`size-4 shrink-0 ${mark}`} /> : <GoesOn />}</span>
      <span className="min-w-0 flex-1 wrap-anywhere" dir="auto">{line.name}</span>
      {line.isLocked && <span className="shrink-0 rounded-full border border-border px-1.5 text-foreground/70" data-changed-locked="">{t('specs.agent.chat.changes.approved')}</span>}
      <span aria-hidden="true" className="flex shrink-0 items-center gap-1.5 tabular-nums">
        {line.comments > 0 && line.state !== 'commented' && <MessageSquare className="size-3.5 text-foreground/65" />}
        {line.adds > 0 && <span className="text-success">+{line.adds}</span>}
        {line.takes > 0 && <span className="text-destructive">−{line.takes}</span>}
      </span>
      <span className="sr-only">. {[state, ...counts].join(', ')}</span>
    </>
  )
  const look = 'flex min-h-6 min-w-0 items-start gap-2 rounded-sm py-0.5 text-start leading-normal pointer-coarse:min-h-11 pointer-coarse:items-center'
  const title = [line.full, state, ...counts].join(', ')
  return (
    <li data-changed-document={line.documentId} data-changed-state={line.state} data-changed-counts={`${line.adds}/${line.takes}`}>
      {line.href ? (
        <ShellLink href={line.href} title={title} className={`${look} hover:text-accent hover:underline underline-offset-2 ${PRESSED}`} onClick={(event) => {
          if (!plainClick(event)) return
          if (line.adds + line.takes > 0) goThrough(line.documentId)
          onFollow?.()
        }} data-changed-link="">
          {words}
        </ShellLink>
      ) : (
        <span title={title} className={look}>{words}</span>
      )}
    </li>
  )
}

export interface AgentChangesCardViewProps {
  lines: readonly Line[]
  chatId: string
  isTruncated: boolean
  /** Somebody else decides here. */
  whoDecides: boolean
  menu: readonly PageBarGroup[]
  /** What the last decision about all documents did. */
  outcome: readonly string[]
  outcomeRef?: RefObject<HTMLDivElement>
  /** What Undo brings back; null where there is nothing to bring back. */
  undo: string | null
  isUndoing: boolean
  onUndo(): void
  onFollow?: (() => void) | undefined
}

export function AgentChangesCardView({ lines, chatId, isTruncated, whoDecides, menu, outcome, outcomeRef, undo, isUndoing, onUndo, onFollow }: AgentChangesCardViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const total = lines.reduce((n, line) => n + line.adds + line.takes, 0)
  const isWriting = lines.some((line) => line.state === 'writing')
  const sum = total > 0 ? t('specs.agent.chat.changed.total', { count: total }) : !isWriting && lines.some((line) => line.state === 'decided') ? t('specs.agent.chat.changed.allDecided') : null
  if (lines.length === 0 && outcome.length === 0) return null
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm" data-changed="" data-changed-chat={chatId} data-changed-total={total}>
      <div className="flex min-w-0 items-center gap-2">
        <h3 id={`${id}-title`} className="min-w-0 flex-1 font-semibold">{lines.length > 0 ? t(isTruncated ? 'specs.agent.chat.changed.titleMore' : 'specs.agent.chat.changed.title', { count: lines.length }) : t('specs.agent.chat.changes.title')}</h3>
        {/* said once while it grows, and not with every change that the agent writes */}
        {sum && <span className="shrink-0 tabular-nums text-foreground/80" data-changed-sum="">{sum}</span>}
        {menu.some((group) => group.entries.some(Boolean)) && <MoreMenu menu={menu} label={t('specs.agent.chat.changed.more')} className={`-my-1 -me-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-foreground/5 pointer-coarse:size-11 [&>svg]:size-4 ${PRESSED}`} data={{ 'data-changed-menu': '' }} />}
      </div>
      {lines.length > 0 && (
        <ul className="relative min-w-0 md:max-h-52 md:overflow-y-auto md:overscroll-contain" tabIndex={lines.length > 8 ? 0 : undefined} aria-labelledby={`${id}-title`} data-changed-list="">
          {lines.map((line) => <DocumentLine key={line.documentId} line={line} whoDecides={whoDecides} onFollow={onFollow} />)}
        </ul>
      )}
      {whoDecides && total > 0 && <p className="text-foreground/70" data-changed-who-decides="">{t('specs.agent.chat.changes.cannotDecide')}</p>}
      <div ref={outcomeRef} tabIndex={-1} aria-live="polite" className={`flex flex-col gap-0.5 rounded-sm ${PRESSED}`} data-changed-outcome="">
        {outcome.map((words, i) => <p key={i} className={i === 0 ? 'font-medium' : 'text-foreground/80'}>{words}</p>)}
        {undo !== null && (
          <button type="button" title={undo} aria-disabled={isUndoing || undefined} aria-busy={isUndoing || undefined} onClick={() => !isUndoing && onUndo()} className={`flex min-h-6 w-fit items-center gap-1.5 rounded-sm font-medium underline underline-offset-2 hover:text-accent pointer-coarse:min-h-11 ${PRESSED}`} data-changed-undo="">
            {isUndoing && <GoesOn />}
            {t('specs.suggestions.dock.undo')}
          </button>
        )}
      </div>
    </section>
  )
}

export interface AgentChangesCardProps {
  client: ChangesClient
  orgId: string
  projectId: string
  chatId: string
  place: ChatPlace | null
  /** Changes when an answer of the chat ends. */
  answerKey: string
  /** What the answer writes now, and how many changes it has written (`written-documents.ts`). */
  written: { now: readonly WrittenDocument[]; count: number }
  /** A document was opened (the drawer closes where it lies over the page). */
  onFollow?(): void
}

export function AgentChangesCard({ client, orgId, projectId, chatId, place, answerKey, written, onFollow }: AgentChangesCardProps) {
  const { t, i18n } = useTranslation()
  const { store, state } = useChatChanges(client, orgId, projectId, chatId)
  const open = useOpenReview()
  const stack = undoStackFor(useSession().session?.user.id ?? null)
  const decided = useDecided(stack)
  const outcomeRef = useRef<HTMLDivElement>(null)
  /** What was decided from here, or brought back, in words; `key`: the decision that Undo brings back. */
  const [said, setSaid] = useState<{ key: string | null; words: readonly string[]; seq: number } | null>(null)
  const [isUndoing, setUndoing] = useState(false)

  // the events say it too; an answer that wrote something or ended is no reason to wait for them
  useEffect(() => {
    void store?.reload()
  }, [answerKey, store, written.count])
  // the button that was pressed is gone with its dialog
  const seq = said?.seq ?? 0
  useEffect(() => {
    if (seq > 0) outcomeRef.current?.focus()
  }, [seq])

  const { menu, dialog } = useEverywhere({ orgId, projectId, chatId, store, state, place, stack, onDone: (result) => {
    const outcome = store?.snapshot().outcome
    const isDecided = result?.documents.some((d) => d.decided.length > 0) === true
    setSaid({ key: isDecided ? (stack.entries()[0]?.key ?? null) : null, words: outcome ? outcomeWords(outcome, t, i18n.language) : [], seq: seq + 1 })
  } })
  const last = decided.find((e) => e.key === said?.key) ?? null
  const undo = () => {
    if (!last || isUndoing) return
    setUndoing(true)
    void undoDecision(client, stack, last, t).then(({ words, problem, canRetry }) => {
      setUndoing(false)
      setSaid({ key: canRetry ? last.key : null, words: problem ? [...words, t(problem)] : words, seq: seq + 1 })
      void store?.reload()
    })
  }

  if (state.problem && !state.changes)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm" data-changed-problem="">
        <span className="text-destructive">{t(state.problem)}</span>
        <button type="button" className={`rounded-sm font-medium underline underline-offset-2 hover:text-accent pointer-coarse:min-h-11 ${PRESSED}`} onClick={() => void store?.reload()} data-changed-retry="">{t('specs.agent.chat.changes.retry')}</button>
      </div>
    )
  const changes = state.changes ? withOpenDocument(state.changes, open) : null
  return (
    <>
      <AgentChangesCardView
        lines={linesOf(changes, written.now, place, (d) => changedDocumentName(d, t))}
        chatId={chatId}
        isTruncated={changes?.truncated === true}
        whoDecides={changes?.canDecide === false}
        menu={[menu]}
        outcome={said?.words ?? []}
        outcomeRef={outcomeRef}
        undo={last && undoWords(last, t)}
        isUndoing={isUndoing}
        onUndo={undo}
        onFollow={onFollow}
      />
      {dialog}
    </>
  )
}
