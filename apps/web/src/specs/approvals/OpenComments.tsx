/**
 * The open comments of the document that somebody is about to approve, the first ones by their words: "1 open comment thread" does not say that
 * somebody asks why it is 15 minutes. What people wrote comes before what an agent found. A press on one closes the dialog and opens it beside
 * its text. Whoever reads the document may read its comments; where they cannot be read now, their number still stands there.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { plainClick } from '../agent/chat/answer-changes'
import { SPECS_LINK as LINK } from '../components/specs-styles'
import { COMMENTS_PANEL_ID } from '../comments/attach'
import { plainSnippet } from '../comments/CommentsPanel'
import { commentAuthor } from '../comments/model'
import { showSpecSidePanel } from '../editor/registries'
import { everyPage, pageAt } from '../every-page'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { threadHref } from '../paths'

/** So many stand there by their words. */
const NAMED = 3

export interface CommentsPlace {
  client: SpecsClient
  orgId: string
  documentId: string
  /** The document's page. */
  href: string
}

/** The threads that are shown: those of people first, the oldest at the top. */
export function firstToSettle(threads: readonly SpecCommentThread[], max = NAMED): SpecCommentThread[] {
  return [...threads].sort((a, b) => Number(a.byAgent) - Number(b.byAgent) || a.createdAt.localeCompare(b.createdAt)).slice(0, max)
}

/**
 * The open threads among which those are. The server answers the oldest first, so three of people are the first three; as long as there are
 * fewer, a later page may hold one: a check by an agent can leave more findings than one page holds.
 */
export function threadsToSettle(client: Pick<SpecsClient, 'call'>, params: { orgId: string; documentId: string }): Promise<SpecCommentThread[]> {
  let ofPeople = 0
  return everyPage(async (cursor) => {
    const { items, nextCursor } = await client.call('specs.comments.listThreads', { params, query: { status: 'open', ...pageAt(cursor) } })
    ofPeople += items.filter((thread) => !thread.byAgent).length
    return { items, nextCursor: ofPeople < NAMED ? nextCursor : null }
  })
}

function useOpenThreads(at: CommentsPlace | null, count: number): readonly SpecCommentThread[] {
  const [threads, setThreads] = useState<readonly SpecCommentThread[]>([])
  const { client, orgId, documentId } = at ?? {}
  useEffect(() => {
    if (!client || !orgId || !documentId || count === 0) return setThreads([])
    let isWanted = true
    threadsToSettle(client, { orgId, documentId }).then(
      (found) => isWanted && setThreads(found),
      () => undefined,
    )
    return () => {
      isWanted = false
    }
  }, [client, orgId, documentId, count])
  return threads
}

export function OpenCommentsView({ threads, count, blocks, href, onLeave }: { threads: readonly SpecCommentThread[]; count: number; blocks: boolean; href: string | null; onLeave?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const words = t('specs.approvals.approve.openComments', { count })
  const shown = count > 0 && href && onLeave ? firstToSettle(threads) : []
  return (
    <li className="flex min-w-0 flex-col gap-1" data-approve-comments={count}>
      <p>
        {words}
        {blocks && count > 0 && <span className="text-destructive"> {t('specs.approvals.approve.blocks')}</span>}
      </p>
      {shown.length > 0 && href && (
        <ul aria-label={words} className="flex min-w-0 flex-col gap-1 ps-3">
          {shown.map((thread) => {
            const first = thread.comments[0]
            if (!first) return null
            return (
              <li key={thread.id} className="min-w-0">
                <ShellLink href={threadHref(href, thread.id)} className={`${LINK} line-clamp-2 min-h-6 wrap-anywhere pointer-coarse:min-h-11`} onClick={(event) => plainClick(event) && onLeave?.()} data-approve-comment={thread.id}>
                  <span dir="auto">{t('specs.approvals.approve.commentOf', { name: commentAuthor(first, t), text: first.deletedAt ? t('specs.comments.thread.deleted') : plainSnippet(first.body) })}</span>
                </ShellLink>
              </li>
            )
          })}
        </ul>
      )}
      {shown.length > 0 && count > shown.length && href && (
        <button
          type="button"
          className={`${LINK} min-h-6 self-start ps-3 text-start pointer-coarse:min-h-11`}
          onClick={() => {
            onLeave?.()
            navigateShell(href)
            // the dialog gives the focus back as it goes
            setTimeout(() => showSpecSidePanel(COMMENTS_PANEL_ID))
          }}
          data-approve-comments-all=""
        >
          {t('specs.approvals.approve.allComments', { count, formatted: formatNumber(count) })}
        </button>
      )}
    </li>
  )
}

/** The line of the dialog's list. Without `at` only the number is said. */
export function OpenComments({ at, count, blocks, onLeave }: { at: CommentsPlace | null; count: number; blocks: boolean; onLeave?: (() => void) | undefined }) {
  return <OpenCommentsView threads={useOpenThreads(at, count)} count={count} blocks={blocks} href={at?.href ?? null} onLeave={onLeave} />
}
