/**
 * AGT-6: a work item's **Agent chats**: the Ask the agent chats their owners shared on the item, newest first, for
 * everyone who can open it. Each is a read-only copy of the chat as it was when shared: its title, who shared it and
 * when, and **Show chat**, which reads its messages (questions as written, answers drawn as Markdown with their
 * citations, the skills an answer used, a Questions card's questions and the answers given).
 *
 * - **Unshare** for the person who shared it and the project's Admins and Owners (`canUnshare`), after a confirmation:
 *   it goes from the item for everyone. A chat already unshared elsewhere leaves the list.
 * - Nothing here changes the chats themselves, and nothing is shared from here: a chat is shared from its own Share
 *   dialog by its owner.
 * - An address that names one (`#chat-<id>`, `sharedChatPath`) opens it and goes to it.
 * - LIV-4: on the new screens an answer that had helpers says so: a card for each, "Helper 1", with how it ended and its steps as
 *   the reader may see them. What each looked into and told the agent stays with the chat's owner; the copy does not have it.
 * - Read again with the item (`reload`), and when the drawer beside the page shares or unshares a chat on this item.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { MessagesSquare } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { PlatformClient, SharedAgentChat, SharedAgentChatMessage, SharedAgentChatSummary } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { relativeTime } from '../../cloud/agents/relative-time'
import { SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_SECTION } from '../components/specs-styles'
import { useNewScreens } from '../hooks/useNewScreens'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { HelperCards } from '../agent/chat/HelperCard'
import { sharedChatAnchor } from '../paths'
import { ItemFold } from './ItemFold'
import { SHARED_CHATS_CHANGED, sharedChatsProblem, type ShareProblem } from '../agent/chat/share'

export interface ItemSharedChatsProps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  orgSlug: string
  projectKey: string
  itemKey: string
  now: number
  locale: string
  /** Raised when the item is read again (project events): the list is read again. */
  reload?: number
  /** On the new screens (WRK-2): a folded section with its number, not there while no chat is shared. */
  fold?: boolean
}

export type SharedChatsState = { status: 'loading' } | { status: 'ready'; items: SharedAgentChatSummary[] } | { status: 'error'; problem: ShareProblem }
type CopyState = { status: 'loading' } | { status: 'ready'; chat: SharedAgentChat } | { status: 'error'; problem: ShareProblem }

const nothingToRead = () => undefined

/** One message of a copy, read-only. `id`: names it among those of this browser, for the cards that a person opened. */
export function SharedMessage({ message, place, id, withHelpers = false }: { message: SharedAgentChatMessage; place: { orgSlug: string; projectKey: string }; id: string; withHelpers?: boolean }) {
  const { t } = useTranslation()
  const agent = message.role === 'agent'
  const steps = message.steps ?? []
  return (
    <li className={`flex flex-col gap-1 rounded-md px-2 py-1.5 text-label-sm ${agent ? 'bg-foreground/[0.03]' : 'border border-border'}`} data-shared-message={message.role} data-shared-summary={message.summary}>
      <p className="font-medium text-foreground/70">
        {message.summary ? t('specs.agent.chat.summary.title') : agent ? t('specs.workItems.sharedChats.agent') : t('specs.workItems.sharedChats.person')}
        {agent && message.status !== 'done' && <span className="ml-2 font-normal text-destructive">{t(message.status === 'failed' ? 'specs.workItems.sharedChats.failed' : 'specs.workItems.sharedChats.canceled')}</span>}
      </p>
      {message.skills.length > 0 && <p className="text-foreground/70">{t('specs.workItems.sharedChats.skills', { names: message.skills.join(', ') })}</p>}
      {withHelpers && message.helpers && (
        <HelperCards
          message={{ id, createdAt: message.createdAt, stepCount: steps.length, status: message.status }}
          helpers={message.helpers}
          steps={{ items: steps, reading: false, failed: false }}
          place={place}
          now={0}
          onRead={nothingToRead}
        />
      )}
      {message.text && (agent ? <AnswerMarkdown text={message.text} citations={message.citations} place={place} diagrams /> : <p className="whitespace-pre-wrap break-words">{message.text}</p>)}
      {message.questions && message.questions.length > 0 && (
        <ul className="list-disc pl-5" data-shared-questions="">
          {message.questions.map((q, i) => (
            <li key={i} className="break-words">
              {q.text}
              {q.options.length > 0 && <span className="text-foreground/70"> ({q.options.join(' / ')})</span>}
            </li>
          ))}
        </ul>
      )}
      {message.answers && (
        <div className="flex flex-col gap-0.5" data-shared-answers="">
          {message.answers.skipped && <p className="text-foreground/70">{t('specs.workItems.sharedChats.skipped')}</p>}
          {message.answers.items.length > 0 && (
            <ul className="list-disc pl-5">
              {message.answers.items.map((a, i) => (
                <li key={i} className="break-words">
                  <span className="text-foreground/70">{a.question}</span> {a.answer}
                </li>
              ))}
            </ul>
          )}
          {message.answers.note && <p className="whitespace-pre-wrap break-words">{t('specs.workItems.sharedChats.note', { note: message.answers.note })}</p>}
        </div>
      )}
    </li>
  )
}

function SharedChatRow({ share, props, onUnshare }: { share: SharedAgentChatSummary; props: ItemSharedChatsProps; onUnshare(share: SharedAgentChatSummary): void }) {
  const { t } = useTranslation()
  const id = useId()
  const anchor = sharedChatAnchor(share.id)
  const [open, setOpen] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const goThere = () => {
      if (window.location.hash !== `#${anchor}`) return
      setOpen(true)
      row.current?.scrollIntoView({ block: 'start' })
      row.current?.focus({ preventScroll: true })
    }
    // after the page is drawn again: a folded section opens for the same address
    let soon: ReturnType<typeof setTimeout>
    const onHash = () => {
      clearTimeout(soon)
      soon = setTimeout(goThere)
    }
    goThere()
    window.addEventListener('hashchange', onHash)
    return () => {
      clearTimeout(soon)
      window.removeEventListener('hashchange', onHash)
    }
  }, [anchor])
  const [copy, setCopy] = useState<CopyState | null>(null)
  const [attempt, setAttempt] = useState(0)
  const newScreens = useNewScreens()
  const { client, orgId, itemKey } = props
  useEffect(() => {
    if (!open) return
    let live = true
    setCopy({ status: 'loading' })
    client.call('specs.agentChats.itemShare', { params: { orgId, key: itemKey, shareId: share.id } }).then(
      (chat) => live && setCopy({ status: 'ready', chat }),
      (error: unknown) => live && setCopy({ status: 'error', problem: sharedChatsProblem(error) }),
    )
    return () => {
      live = false
    }
    // the share's time says when its copy changed (shared again)
  }, [open, client, orgId, itemKey, share.id, share.sharedAt, attempt])
  const title = share.title.trim() || t('specs.workItems.sharedChats.untitled')
  const who = share.sharedByName ?? t('specs.workItems.formerMember')
  return (
    <li ref={row} id={anchor} tabIndex={-1} className="flex scroll-mt-20 flex-col gap-2 rounded-md border border-border p-3 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-shared-chat={share.id}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="min-w-0 break-words text-label font-medium" data-shared-chat-title="">
            {title}
          </span>
          <span className="text-label-sm text-foreground/70">
            <span {...nameProps(who)} />
            {' · '}
            <time dateTime={share.sharedAt}>{relativeTime(share.sharedAt, props.now, props.locale) ?? ''}</time>
            {' · '}
            {t('specs.workItems.sharedChats.messages', { count: share.messageCount })}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <SecondaryButton className="!px-3 text-label-sm" aria-expanded={open} aria-controls={`${id}-copy`} onClick={() => setOpen((o) => !o)} data-shared-chat-toggle="">
            {open ? t('specs.workItems.sharedChats.hide') : t('specs.workItems.sharedChats.show')}
          </SecondaryButton>
          {share.canUnshare && (
            <SecondaryButton className="!px-3 text-label-sm" aria-haspopup="dialog" onClick={() => onUnshare(share)} data-shared-chat-unshare="">
              {t('specs.workItems.sharedChats.unshare')}
            </SecondaryButton>
          )}
        </div>
      </div>
      <div id={`${id}-copy`} hidden={!open}>
        {open && copy?.status === 'loading' && <LoadingStatus>{t('specs.workItems.sharedChats.loadingChat')}</LoadingStatus>}
        {open && copy?.status === 'error' && (
          <div className="flex flex-wrap items-center gap-2 text-label-sm" data-shared-chat-problem="">
            <span className="text-destructive">{t(copy.problem.key, copy.problem.values)}</span>
            <SecondaryButton className="!px-3 text-label-sm" onClick={() => setAttempt((n) => n + 1)}>
              {t('specs.workItems.sharedChats.retry')}
            </SecondaryButton>
          </div>
        )}
        {open && copy?.status === 'ready' && (
          <ol className="flex flex-col gap-1.5" aria-label={t('specs.workItems.sharedChats.copyLabel', { title })} data-shared-chat-messages="">
            {copy.chat.messages.map((m, i) => (
              <SharedMessage key={i} id={`${share.id}:${i}`} withHelpers={newScreens} message={m} place={{ orgSlug: props.orgSlug, projectKey: props.projectKey }} />
            ))}
          </ol>
        )}
      </div>
    </li>
  )
}

/** The section's list as it stands: reading, refused (with Try again), none, or the chats. */
export function SharedChatsList({ list, props, onRetry, onUnshare }: { list: SharedChatsState; props: ItemSharedChatsProps; onRetry(): void; onUnshare(share: SharedAgentChatSummary): void }) {
  const { t } = useTranslation()
  if (list.status === 'loading') return <LoadingStatus>{t('specs.workItems.sharedChats.loading')}</LoadingStatus>
  if (list.status === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-2 text-label-sm" data-item-shared-chats-problem="">
        <span className="text-destructive">{t(list.problem.key, list.problem.values)}</span>
        <SecondaryButton className="!px-3 text-label-sm" onClick={onRetry}>
          {t('specs.workItems.sharedChats.retry')}
        </SecondaryButton>
      </div>
    )
  }
  if (list.items.length === 0) {
    return (
      <p className="text-label-sm text-foreground/70" data-item-shared-chats-none="">
        {t('specs.workItems.sharedChats.none')}
      </p>
    )
  }
  return (
    <ul className="flex flex-col gap-2">
      {list.items.map((s) => (
        <SharedChatRow key={s.id} share={s} props={props} onUnshare={onUnshare} />
      ))}
    </ul>
  )
}

export function ItemSharedChats(props: ItemSharedChatsProps) {
  const { t } = useTranslation()
  const { client, orgId, itemKey, reload } = props
  const id = useId()
  const [list, setList] = useState<SharedChatsState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [asking, setAsking] = useState<SharedAgentChatSummary | null>(null)
  const [said, setSaid] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const section = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    let live = true
    client.call('specs.agentChats.itemShares', { params: { orgId, key: itemKey } }).then(
      (out) => live && setList({ status: 'ready', items: out.items }),
      (error: unknown) => live && setList((s) => (s.status === 'ready' ? s : { status: 'error', problem: sharedChatsProblem(error) })),
    )
    return () => {
      live = false
    }
  }, [client, orgId, itemKey, reload, attempt])

  // a chat shared or unshared in the drawer beside this page: the list is read again
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onChanged = (e: Event) => {
      const item = (e as CustomEvent<{ key?: string }>).detail
      if (item?.key === itemKey) setAttempt((n) => n + 1)
    }
    window.addEventListener(SHARED_CHATS_CHANGED, onChanged)
    return () => window.removeEventListener(SHARED_CHATS_CHANGED, onChanged)
  }, [itemKey])

  // the chat that the address names: its section stands open
  const [named, setNamed] = useState(() => (typeof window === 'undefined' ? '' : window.location.hash))
  useEffect(() => {
    // drawn at once: the row goes to itself right after
    const onHash = () => flushSync(() => setNamed(window.location.hash))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const drop = (share: SharedAgentChatSummary) => setList((s) => (s.status === 'ready' ? { status: 'ready', items: s.items.filter((x) => x.id !== share.id) } : s))

  const rest = (
    <>
      <p ref={section} className="sr-only" aria-live="polite" data-item-shared-chats-live="">
        {said}
      </p>
      {asking && (
        <ConfirmDialog
          name="shared-chat-unshare"
          danger
          title={t('specs.workItems.sharedChats.unshareTitle')}
          description={<p>{t('specs.workItems.sharedChats.unshareBody', { title: asking.title.trim() || t('specs.workItems.sharedChats.untitled') })}</p>}
          confirmLabel={t('specs.workItems.sharedChats.unshareYes')}
          busyLabel={t('specs.workItems.sharedChats.unsharing')}
          describe={sharedChatsProblem}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            try {
              await client.call('specs.agentChats.unshare', { params: { orgId, key: itemKey, shareId: asking.id } })
            } catch (error) {
              // already unshared elsewhere: it is gone all the same
              if (sharedChatsProblem(error).key !== 'specs.workItems.sharedChats.errors.gone') throw error
            }
            drop(asking)
            setSaid(t('specs.workItems.sharedChats.unshared'))
            setAsking(null)
            // its row (and the button that opened the dialog) is gone: the keyboard goes to the section's heading
            focusSoon(() => heading.current ?? section.current?.parentElement?.querySelector<HTMLElement>('[data-item-fold="chats"] button') ?? document.querySelector<HTMLElement>('[data-item-comment-input]'))
          }}
        />
      )}
    </>
  )
  if (props.fold) {
    const failed = list.status === 'error'
    const isNamed = list.status === 'ready' && list.items.some((share) => named === `#${sharedChatAnchor(share.id)}`)
    return (
      <>
        {(failed || (list.status === 'ready' && list.items.length > 0)) && (
          <ItemFold name="chats" key={list.status} isOpen={failed || (isNamed && named)} title={t('specs.workItems.sharedChats.title')} count={failed ? null : list.items.length}>
            <div data-item-shared-chats=""><SharedChatsList list={list} props={props} onRetry={() => setAttempt((n) => n + 1)} onUnshare={setAsking} /></div>
          </ItemFold>
        )}
        {rest}
      </>
    )
  }
  return (
    <section aria-labelledby={`${id}-h`} className={SPECS_SECTION} data-item-shared-chats="">
      <h2 id={`${id}-h`} ref={heading} tabIndex={-1} className={`${SPECS_HEADING} outline-none`}>
        <MessagesSquare aria-hidden="true" className={SPECS_HEADING_ICON} />
        {t('specs.workItems.sharedChats.title')}
      </h2>
      <p className="text-label-sm text-foreground/70">{t('specs.workItems.sharedChats.intro')}</p>
      <SharedChatsList list={list} props={props} onRetry={() => setAttempt((n) => n + 1)} onUnshare={setAsking} />
      {rest}
    </section>
  )
}
