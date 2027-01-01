/**
 * AGT-6: **Share on work item…** of the open chat (its title row, beside Delete): a dialog that shares a read-only copy
 * of the chat on a work item of the project, and lists the items it is shared on, each with **Unshare**.
 *
 * - The dialog says first what sharing does: everyone who can open the item reads the copy, as the chat is now; the
 *   copy belongs to the project (it stays after the chat is deleted and is not in the person's export); unsharing
 *   removes it for everyone. Nothing is shared until the person presses **Share**.
 * - The item is typed as its key (the drawer's work item is offered first); a key typed in small letters is read in
 *   capitals, and anything that is not a key says so before a request goes. Sharing on the same item again replaces
 *   the copy with the chat as it is now.
 * - One request per press (a second press while it runs does nothing; the press's own idempotency key); a refusal is
 *   said in the dialog (`share.ts`), and what was shared or unshared is announced (`aria-live`).
 * - Shown only while `specs.agent_chat_sharing` is on, to people whose role may comment (a Viewer reads shared chats
 *   on items and shares none), once the chat has a finished answer.
 */
import { LoadingStatus } from '../../../shell/LoadingState'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type PlatformClient, type SharedAgentChatSummary } from '@nexgile/platform-client'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ShellLink } from '../../components/parts'
import { workItemPath } from '../../paths'
import type { ChatPlace } from './answer'
import { announceSharedChats, itemKeyOf, shareProblem, sharedChatsProblem, type ShareProblem } from './share'

/** Where the dialog shares, and whether the person may. */
export interface ShareSource {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  /** The person's role on the project may comment (`document.comment`): a Viewer shares nothing. */
  canShare: boolean
  /** EAS-2: they may write in the project, so they may hand a question to somebody else. */
  canAsk?: boolean
  /** The work item the page shows (the drawer's chip): the dialog offers it first. */
  itemKey?: string | null
}

export interface ShareChatDialogProps {
  source: ShareSource
  chatId: string
  place: ChatPlace | null
  now: number
  locale: string
  onClose(): void
  /** A link to an item was followed (the drawer closes where it lies over the page). */
  onFollow?(): void
}

export type ShareListState = { status: 'loading' } | { status: 'ready'; items: SharedAgentChatSummary[] } | { status: 'error'; problem: ShareProblem }

/** What the typed item says: its key (null: not one), whether something is typed, and whether the chat is shared there. */
export function shareForm(text: string, shared: readonly Pick<SharedAgentChatSummary, 'item'>[]): { key: string | null; typed: boolean; already: boolean; hint: string } {
  const key = itemKeyOf(text)
  const typed = text.trim() !== ''
  const already = key !== null && shared.some((s) => s.item.key === key)
  const hint = typed && !key ? 'specs.agent.chat.share.notAKey' : already ? 'specs.agent.chat.share.againHint' : 'specs.agent.chat.share.itemHint'
  return { key, typed, already, hint }
}

/** The items the chat is shared on, each with Unshare (the dialog's list), or what stands in for them. */
export function SharedOnList({ list, place, now, locale, unsharing, busy, onRetry, onUnshare, onFollow }: {
  list: ShareListState
  place: ChatPlace | null
  now: number
  locale: string
  unsharing: string | null
  busy: boolean
  onRetry(): void
  onUnshare(share: SharedAgentChatSummary): void
  onFollow(): void
}) {
  const { t } = useTranslation()
  if (list.status === 'loading') return <LoadingStatus>{t('specs.agent.chat.share.loading')}</LoadingStatus>
  if (list.status === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-2 text-label-sm" data-chat-share-list-problem="">
        <span className="text-destructive">{t(list.problem.key, list.problem.values)}</span>
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onRetry}>
          {t('specs.agent.chat.share.retry')}
        </SecondaryButton>
      </div>
    )
  }
  if (list.items.length === 0) return <p className="text-label-sm text-foreground/65" data-chat-share-none="">{t('specs.agent.chat.share.none')}</p>
  return (
    <ul className="flex flex-col gap-1.5">
      {list.items.map((s) => {
        const name = `${s.item.key} ${s.item.title}`
        return (
          <li key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-border px-2 py-1.5 text-label-sm" data-chat-share-row={s.item.key}>
            {place ? (
              <ShellLink href={workItemPath(place.orgSlug, place.projectKey, s.item.key)} className="min-w-0 flex-1 basis-40 break-words underline underline-offset-2" onClick={onFollow}>
                {name}
              </ShellLink>
            ) : (
              <span className="min-w-0 flex-1 basis-40 break-words">{name}</span>
            )}
            <time dateTime={s.sharedAt} className="text-foreground/65">
              {t('specs.agent.chat.share.sharedAt', { when: relativeTime(s.sharedAt, now, locale) ?? '' })}
            </time>
            <SecondaryButton className="h-7 px-2 text-label-sm" disabled={unsharing !== null || busy} onClick={() => onUnshare(s)} aria-label={t('specs.agent.chat.share.unshareFrom', { key: s.item.key })} data-chat-unshare="">
              {unsharing === s.id ? t('specs.agent.chat.share.unsharing') : t('specs.agent.chat.share.unshare')}
            </SecondaryButton>
          </li>
        )
      })}
    </ul>
  )
}

export function ShareChatDialog({ source, chatId, place, now, locale, onClose, onFollow }: ShareChatDialogProps) {
  const { t } = useTranslation()
  const { client, orgId } = source
  const id = useId()
  const [list, setList] = useState<ShareListState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [text, setText] = useState(source.itemKey ?? '')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<ShareProblem | null>(null)
  const [said, setSaid] = useState('')
  const [unsharing, setUnsharing] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setList({ status: 'loading' })
    client.call('specs.agentChats.shares', { params: { orgId, chatId } }).then(
      (out) => live && setList({ status: 'ready', items: out.items }),
      (error: unknown) => live && setList({ status: 'error', problem: sharedChatsProblem(error) }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, chatId, attempt])

  const { key, typed, already, hint } = shareForm(text, list.status === 'ready' ? list.items : [])

  const share = async () => {
    if (running.current || !key) return
    running.current = true
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      const out = await client.call('specs.agentChats.share', { params: { orgId, chatId }, body: { item: key } }, { idempotencyKey: createIdempotencyKey() })
      setList((s) => (s.status === 'ready' ? { status: 'ready', items: [out.share, ...s.items.filter((x) => x.id !== out.share.id)] } : { status: 'ready', items: [out.share] }))
      setSaid(t(already ? 'specs.agent.chat.share.updated' : 'specs.agent.chat.share.done', { key: out.share.item.key }))
      announceSharedChats(out.share.item)
    } catch (error) {
      setProblem(shareProblem(error, key))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const unshare = async (s: SharedAgentChatSummary) => {
    if (unsharing !== null) return
    setUnsharing(s.id)
    setProblem(null)
    setSaid('')
    try {
      await client.call('specs.agentChats.unshare', { params: { orgId, key: s.item.id, shareId: s.id } })
      setList((st) => (st.status === 'ready' ? { status: 'ready', items: st.items.filter((x) => x.id !== s.id) } : st))
      setSaid(t('specs.agent.chat.share.removed', { key: s.item.key }))
      announceSharedChats(s.item)
    } catch (error) {
      const p = sharedChatsProblem(error)
      // already unshared (another tab, a project admin) or the item deleted: it is not shared there any more
      if (p.key === 'specs.workItems.sharedChats.errors.gone') {
        setList((st) => (st.status === 'ready' ? { status: 'ready', items: st.items.filter((x) => x.id !== s.id) } : st))
        setSaid(t('specs.agent.chat.share.removed', { key: s.item.key }))
      } else setProblem(p)
    } finally {
      setUnsharing(null)
    }
  }

  const follow = () => {
    onClose()
    onFollow?.()
  }

  return (
    <SettingsDialog
      name="agent-chat-share"
      wide
      title={t('specs.agent.chat.share.title')}
      description={
        <>
          <p>{t('specs.agent.chat.share.privacy')}</p>
          <p className="text-foreground/70">{t('specs.agent.chat.share.privacyCopy')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void share()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} data-chat-share-close="">
            {t('specs.agent.chat.share.close')}
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !key} aria-disabled={busy || !key} data-chat-share-submit="">
            {busy ? t('specs.agent.chat.share.sharing') : already ? t('specs.agent.chat.share.again') : t('specs.agent.chat.share.submit')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-item`} className="text-label-sm font-medium">
          {t('specs.agent.chat.share.item')}
        </label>
        <input
          id={`${id}-item`}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setProblem(null)
          }}
          maxLength={16}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('specs.agent.chat.share.itemPlaceholder')}
          aria-describedby={`${id}-hint`}
          aria-invalid={typed && !key}
          className="h-8 w-48 max-w-full rounded-md border border-border bg-background px-2 font-mono text-label-sm"
          data-chat-share-item=""
        />
        <p id={`${id}-hint`} className={`text-label-sm ${typed && !key ? 'text-destructive' : 'text-foreground/65'}`} data-chat-share-hint="">
          {t(hint, { key })}
        </p>
      </div>
      {problem && !problem.silent && (
        <p role="alert" className="text-label-sm text-destructive" data-chat-share-problem={problem.key}>
          {t(problem.key, problem.values)}
        </p>
      )}
      <p className="text-label-sm text-foreground/80" aria-live="polite" data-chat-share-live="">
        {said}
      </p>
      <section aria-labelledby={`${id}-on`} className="flex flex-col gap-1.5" data-chat-share-list="">
        <h3 id={`${id}-on`} className="text-label font-semibold">
          {t('specs.agent.chat.share.sharedOn')}
        </h3>
        <SharedOnList list={list} place={place} now={now} locale={locale} unsharing={unsharing} busy={busy} onRetry={() => setAttempt((n) => n + 1)} onUnshare={(x) => void unshare(x)} onFollow={follow} />
      </section>
    </SettingsDialog>
  )
}
