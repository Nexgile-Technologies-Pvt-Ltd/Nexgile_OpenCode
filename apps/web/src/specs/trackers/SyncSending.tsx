/**
 * The card that starts and stops it (docs/specs/jira.md; JSY-4, docs/specs/azure-boards.md): whether work items follow
 * their tickets, and what is sent the other way round.
 *
 * - Before somebody presses **Start** it is a test: the list says what would be sent with what is chosen on the page, also
 *   before it is saved, and nothing is.
 * - **Start** asks for a sign-in that may write, with the reason, and nowhere before: a token, or in Azure DevOps also an
 *   application. One that is stored already is used again. What somebody typed is forgotten when the question closes. A Jira
 *   that a relay reaches needs none: the relay's file has it, and says in which projects something may be changed. It
 *   saves what is chosen, and turns on that work items follow their tickets, too.
 * - **Only follow the tickets** turns on that alone, for which no other sign-in is needed.
 * - **Stop** asks nothing: it counts before the next change is sent, and both sides stay as they are.
 * - What the tracker refused stands here with its words, a link to the work item, and **Try again**.
 *
 * `SyncPage.tsx` reads the settings and sends the requests; the lists are read here.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ticketKindOf, WORK_ITEM_TICKET_FIELDS, type TrackerChanges, type TrackerChangeToSend, type TrackerSendingBody, type TrackerSync, type WorkItemPriority } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDate, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { CredentialFields } from '../../settings/pages/ConnectionParts'
import { connectionProblem, emptyForm, hasProblems, writerBody, writerProblems, type ConnectionField, type FormProblems } from '../../settings/pages/connection-model'
import { useKeptMost } from '../../shell/kept-place'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { FIELD_KEYS, PRIORITY_KEYS } from '../items/model'
import { TicketLink, ticketProblemWords } from '../items/ticket'
import { whenWords } from '../knowledge/sources-model'
import { workItemPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import './sync.css'
import { sendingProblem, syncProblem } from './sync-model'
import { useTrackerWords } from './words'

/** Rows of a list at first, and with each press of the button below it. */
export const ROWS = 10

export interface SyncSendingProps {
  orgId: string
  orgSlug: string
  projectKey: string
  view: TrackerSync
  /** What is chosen on the page, saved or not. */
  owners: TrackerSync['owners']
  client: SpecsClient
  busy: boolean
  /** What is chosen cannot be saved, so it cannot start either. */
  blocked?: boolean
  locale: string
  now: number
  /** Changes whenever the settings were read: the lists are read again then. */
  readAt: number
  onAskStart(): void
  onAskFollow(): void
  onUnfollow(): void
  onStop(forget: boolean): void
  onRetry(): void
  /** What was done, and what was refused. */
  children?: ReactNode
}

export function SyncSending({ orgId, orgSlug, projectKey, view, owners, client, busy, blocked = false, locale, now, readAt, onAskStart, onAskFollow, onUnfollow, onStop, onRetry, children }: SyncSendingProps) {
  const { t } = useTrackerWords(view.tracker.kind)
  const id = useId()
  const { sending, tracker } = view
  const [lists, setLists] = useState<TrackerChanges | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const turn = useRef(0)
  const sends = sentWith(sending.on ? view.owners : owners)
  /** Asked for only where it is another than what is saved: the list then says what would be, before anybody saves. */
  const asIf = sends.join() === sentWith(view.owners).join() ? undefined : sends.join()
  const reads = view.on || view.enabled
  const read = useCallback(async () => {
    const mine = ++turn.current
    try {
      const found = await client.call('specs.trackerSending.changes', { params: { orgId, trackerId: tracker.id }, query: asIf === undefined ? {} : { sends: asIf } })
      if (mine !== turn.current) return
      setLists(found)
      setProblem(null)
    } catch (error) {
      if (mine === turn.current) setProblem(syncProblem(error))
    }
  }, [asIf, client, orgId, tracker.id])
  useEffect(() => {
    if (reads) void read()
    return () => {
      turn.current += 1
    }
  }, [read, readAt, reads])

  const connected = tracker.state !== 'disconnected'
  const usable = view.canManage && connected
  const starts = usable && !sending.on && sending.enabled && view.enabled
  const count = (n: number) => ({ count: n, number: formatNumber(n, { locale }) })
  const stuck = view.on && sending.on ? sendingProblem(sending) : null
  const bad = stuck !== null && !stuck.waits
  const button = (name: string, label: string, press: () => void, danger = false) => (
    <SecondaryButton className={`min-h-9 ${danger ? '!text-destructive hover:!bg-destructive-tint' : ''}`} disabled={busy} onClick={press} data-sync-sending-action={name}>{label}</SecondaryButton>
  )
  const itemLink = (item: { key: string; title: string }) => <ShellLink href={workItemPath(orgSlug, projectKey, item.key)} className="inline-flex min-h-6 items-center underline underline-offset-2 wrap-anywhere">{t('specs.trackers.sync.sending.item', { key: item.key, title: item.title })}</ShellLink>

  return (
    <section aria-labelledby={id} className="sync-start" data-mapping-section="sending">
      <header data-sync-sending={sending.on && view.on ? 'on' : 'test'} {...(bad ? { 'data-sync-stuck': '' } : {})}>{t(sending.on && view.on ? 'specs.trackers.sync.sending.isOn' : 'specs.trackers.sync.sending.isTest')}</header>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={id}>{t(view.on ? 'specs.trackers.sync.sending.title' : 'specs.trackers.sync.sending.titleOff')}</h3>
        {!view.on && usable && view.enabled && <p className="text-label-sm text-foreground/70">{t('specs.trackers.sync.offHelp')}</p>}
      </div>
      {children}
      {view.on && !sending.enabled && <Notice tone="info">{t('specs.trackers.sync.sending.off')}</Notice>}
      {stuck && <Notice {...(stuck.waits ? { tone: 'info' as const } : {})}><span data-sync-sending-problem={sending.problem}>{t(stuck.key, { when: sending.waitsUntil ? whenWords(sending.waitsUntil, now, locale) : '' })}</span></Notice>}

      <ul className="sync-facts">
        {view.on && (
          <>
            <li data-sync-pairs={view.pairs.all}>{t('specs.trackers.sync.pairs', count(view.pairs.all))} {view.changedAt ? t('specs.trackers.sync.changedAt', { when: whenWords(view.changedAt, now, locale) }) : t('specs.trackers.sync.neverChanged')}</li>
            {view.pairs.problems > 0 && <li data-sync-problems={view.pairs.problems}>{t('specs.trackers.sync.problems', count(view.pairs.problems))}</li>}
            {view.pairs.gone > 0 && <li data-sync-gone={view.pairs.gone}>{t('specs.trackers.sync.gone', count(view.pairs.gone))}</li>}
          </>
        )}
        <li data-sync-sends="">{sends.length > 0 ? t('specs.workItems.ticket.sends', { fields: formatList(sends.map((field) => t(FIELD_KEYS[field] as string)), { locale }) }) : t('specs.trackers.sync.sending.noField')}</li>
        {view.on && sending.on && <li>{sending.sentAt ? t('specs.trackers.sync.sending.sentAt', { when: whenWords(sending.sentAt, now, locale) }) : t('specs.trackers.sync.sending.neverSent')}</li>}
        {view.on && sending.on && sending.waiting > 0 && <li data-sync-waiting={sending.waiting}>{t('specs.trackers.sync.sending.waiting', count(sending.waiting))}</li>}
        {sending.writer && (
          <li data-sync-writer="">
            {sending.writer.relay ? t('specs.trackers.sync.sending.writerRelay') : t('specs.trackers.sync.sending.writer', { name: sending.writer.setBy ?? t('specs.workItems.formerMember'), when: whenWords(sending.writer.setAt, now, locale) })}
            {sending.writer.expiresAt && <> {t('specs.trackers.sync.sending.writerEnds', { date: formatDate(sending.writer.expiresAt, { locale }) })}</>}
          </li>
        )}
      </ul>

      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void read()} />}
      {lists && (sends.length > 0 || lists.changes.length > 0) && (
        <List name="changes" title={t(sending.on && view.on ? 'specs.trackers.sync.sending.waits' : 'specs.trackers.sync.sending.would')} none={t(sending.on && view.on ? 'specs.trackers.sync.sending.nothingWaits' : 'specs.trackers.sync.sending.nothingWould')} more={lists.moreChanges} rows={lists.changes.map((change) => ({
          id: `${change.ticket.key} ${change.field}`,
          about: <>{itemLink(change.item)} <TicketLink ticket={change.ticket}>{change.ticket.key}</TicketLink></>,
          words: <>{changeWords(change, locale, t)}{change.putsBack && <span className="text-foreground/70"> {t('specs.trackers.sync.sending.putsBack')}</span>}</>,
        }))} />
      )}
      {lists && lists.problems.length > 0 && (
        <List name="problems" title={t(sending.on && view.on ? 'specs.trackers.sync.sending.refused' : 'specs.trackers.sync.sending.wouldNot')} none="" more={lists.moreProblems} rows={lists.problems.map((p) => {
          const words = ticketProblemWords({ ...p.ticket, kind: ticketKindOf(tracker.kind) }, p, locale, t)
          return { id: `${p.ticket.key} ${p.field} ${p.code}`, about: <>{itemLink(p.item)} <TicketLink ticket={p.ticket}>{p.ticket.key}</TicketLink></>, words: t(words.key, words.values) }
        })}>
          {usable && view.on && sending.on && sending.enabled && lists.problems.some((p) => sends.includes(p.field)) && button('retry', t('specs.trackers.sync.sending.tryAll'), onRetry)}
        </List>
      )}

      {view.canManage && (
        <div className="sync-actions">
          {starts && <PrimaryButton className="min-h-10" disabled={busy || blocked} onClick={onAskStart} data-sync-sending-action="start">{t('specs.trackers.sync.sending.start')}</PrimaryButton>}
          {usable && view.on && sending.on && button('stop', t('specs.trackers.sync.sending.stop'), () => onStop(false))}
          {usable && view.on && sending.on && sending.enabled && bad && (sending.writer?.relay ? button('again', t('specs.trackers.sync.sending.again'), onAskStart) : button('token', t('specs.trackers.sync.sending.replace'), onAskStart))}
          {!view.on && usable && view.enabled && <SecondaryButton className="min-h-9" disabled={busy || blocked} onClick={onAskFollow} data-sync-turn="on">{t('specs.trackers.sync.turnOn')}</SecondaryButton>}
          {view.on && <SecondaryButton className="min-h-9" disabled={busy} onClick={onUnfollow} data-sync-turn="off">{t('specs.trackers.sync.turnOff')}</SecondaryButton>}
          {/* turning it off keeps the sign-in: it is said, and can be deleted, all the same */}
          {usable && sending.writer && !sending.writer.relay && button('forget', t('specs.trackers.sync.sending.forget'), () => onStop(true), true)}
        </div>
      )}
    </section>
  )
}

/** The fields that go to the ticket. */
export const sentWith = (owners: TrackerSync['owners']) => WORK_ITEM_TICKET_FIELDS.filter((field) => owners[field] === 'nexgile')

/** One change in a sentence: the ticket's value, and what it becomes. A description is not repeated. */
export function changeWords(change: Pick<TrackerChangeToSend, 'field' | 'from' | 'to'>, locale: string, t: (key: string, values?: Record<string, string>) => string): string {
  const field = t(FIELD_KEYS[change.field] as string)
  if (change.field === 'purpose') return t('specs.trackers.sync.sending.changeText', { field })
  const said = (value: string | null) => {
    if (value === null) return t('specs.trackers.sync.sending.empty')
    return change.field === 'dueDate' ? formatDate(`${value}T00:00:00Z`, { locale, timeZone: 'UTC' }) : value
  }
  const to = change.field === 'priority' && change.to !== null && Object.hasOwn(PRIORITY_KEYS, change.to) ? t(PRIORITY_KEYS[change.to as WorkItemPriority]) : said(change.to)
  return t('specs.trackers.sync.sending.change', { field, from: said(change.from), to })
}

function List({ name, title, none, more, rows, children }: { name: string; title: string; none: string; more: boolean; rows: ReadonlyArray<{ id: string; about: ReactNode; words: ReactNode }>; children?: ReactNode }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [shown, setShown] = useKeptMost(`sync-${name}`, ROWS)
  const left = rows.length - shown
  return (
    <div className="flex min-w-0 flex-col gap-2" data-sync-list={name}>
      <h4 id={id} className="text-label-sm font-medium">{title}</h4>
      {rows.length === 0 ? <p className="text-label-sm text-foreground/70">{none}</p> : (
        <ul aria-labelledby={id} className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
          {rows.slice(0, shown).map((row) => (
            <li key={row.id} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-sync-row={row.id}>
              <span className="flex min-w-0 flex-wrap items-center gap-x-3">{row.about}</span>
              <span className="wrap-anywhere">{row.words}</span>
            </li>
          ))}
        </ul>
      )}
      {left > 0 && <SecondaryButton className="min-h-9 w-fit" onClick={() => setShown(shown + ROWS)} data-sync-list-more={name}>{t('specs.trackers.sync.morePeople', { count: left, number: formatNumber(left, { locale: i18n.language || 'en' }) })}</SecondaryButton>}
      {left <= 0 && more && <p className="text-caption text-foreground/70">{t('specs.trackers.sync.sending.more', { number: formatNumber(rows.length, { locale: i18n.language || 'en' }) })}</p>}
      {children}
    </div>
  )
}

const TOKEN_KEYS: Readonly<Record<TrackerSync['tracker']['kind'], string>> = {
  jira_cloud: 'specs.trackers.sync.sending.tokenCloud',
  jira_datacenter: 'specs.trackers.sync.sending.tokenDataCenter',
  azure_devops: 'specs.trackers.sync.sending.tokenAzure',
  github_issues: 'specs.trackers.sync.sending.tokenGithub',
  gitlab_issues: 'specs.trackers.sync.sending.tokenGitlab',
  linear: 'specs.trackers.sync.sending.keyLinear',
}
/** The fields of a sign-in, in the order they stand in. */
const CREDENTIAL_ORDER = ['tenant', 'clientId', 'token', 'secret', 'certificate', 'privateKey', 'ends'] as const satisfies readonly ConnectionField[]

/** The question before the first change is sent: why a second sign-in is needed, and what happens then on both sides. `onStart` throws what the server refuses. */
export function StartSendingDialog({ view, owners, locale, onStart, onClose }: { view: TrackerSync; owners: TrackerSync['owners']; locale: string; onStart(body: TrackerSendingBody): Promise<void>; onClose(): void }) {
  const { t } = useTrackerWords(view.tracker.kind)
  const id = useId()
  const { kind } = view.tracker
  const { writer } = view.sending
  const [form, setForm] = useState(() => emptyForm(kind))
  /** Whether a sign-in is typed here: always the first time, and where the one that is stored works no more. */
  const [asks, setAsks] = useState(writer === null || (!writer.relay && sendingProblem(view.sending)?.waits === false))
  const [left, setLeft] = useState<ReadonlySet<ConnectionField>>(new Set())
  const [refused, setRefused] = useState<FormProblems>({})
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const mine = writerProblems(form, new Date(serverNow()))
  const problems: FormProblems = { ...Object.fromEntries(Object.entries(mine).filter(([field]) => left.has(field as ConnectionField))), ...refused }
  const sends = sentWith(owners)
  const sets = WORK_ITEM_TICKET_FIELDS.filter((field) => owners[field] === 'jira')

  const fieldOf = (found: FormProblems) => document.getElementById(`${id}-${CREDENTIAL_ORDER.find((field) => found[field])}`)
  async function start() {
    if (running.current) return
    setProblem(null)
    if (asks && hasProblems(mine)) {
      setLeft(new Set(CREDENTIAL_ORDER))
      fieldOf(mine)?.focus()
      return
    }
    running.current = true
    setBusy(true)
    try {
      await onStart(asks ? writerBody(form) : {})
      onClose()
    } catch (error) {
      const { fieldProblems } = connectionProblem(error, writer?.relay ? { ...form, reach: 'relay' } : form)
      const [first] = Object.values(fieldProblems ?? {})
      if (writer?.relay && first) setProblem(first)
      else if (fieldProblems && CREDENTIAL_ORDER.some((field) => fieldProblems[field])) {
        // a stored one that does not do any more is replaced here
        setAsks(true)
        setRefused(fieldProblems)
        focusSoon(() => fieldOf(fieldProblems))
      } else setProblem(syncProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="start-sending"
      wide
      title={t('specs.trackers.sync.sending.startTitle', { project: view.tracker.name })}
      description={
        <>
          <p>{t('specs.trackers.sync.sending.startHelp')}</p>
          <p data-sync-start-fields="">{sends.length > 0 ? t('specs.workItems.ticket.sends', { fields: formatList(sends.map((f) => t(FIELD_KEYS[f] as string)), { locale }) }) : t('specs.trackers.sync.sending.noField')}</p>
          {!view.on && sets.length > 0 && <p data-sync-start-sets="">{t('specs.trackers.sync.sending.startSets', { fields: formatList(sets.map((f) => t(FIELD_KEYS[f] as string)), { locale }) })}</p>}
          {(asks || writer?.relay) && <p>{t(writer?.relay ? 'specs.trackers.sync.sending.relayWhy' : 'specs.trackers.sync.sending.tokenWhy')}</p>}
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        void start()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} data-sync-start-confirm="">{t(busy ? 'specs.trackers.sync.sending.starting' : 'specs.trackers.sync.sending.start')}</PrimaryButton>
        </>
      }
    >
      {asks ? (
        <div className="flex min-w-0 flex-col gap-4">
          <CredentialFields
            id={id}
            form={form}
            problems={problems}
            busy={busy}
            tokenHint={t(TOKEN_KEYS[kind])}
            endsHint={t('specs.trackers.sync.sending.tokenEnds')}
            onChange={(next) => {
              setForm((was) => ({ ...was, ...next }))
              setRefused({})
            }}
            onLeave={(field) => form[field] && setLeft((was) => new Set([...was, field]))}
          />
        </div>
      ) : !writer?.relay && (
        <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm">
          <p data-sync-start-stored="">{t('specs.trackers.sync.sending.stored', { name: writer?.setBy ?? t('specs.workItems.formerMember') })}</p>
          <SecondaryButton className="min-h-9" disabled={busy} onClick={() => setAsks(true)} data-sync-start-other="">{t('specs.trackers.sync.sending.other')}</SecondaryButton>
        </div>
      )}
      {problem && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
