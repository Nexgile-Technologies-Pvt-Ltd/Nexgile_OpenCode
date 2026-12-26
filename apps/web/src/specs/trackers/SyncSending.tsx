/**
 * What is sent from the work items to their tickets (JSY-2.2, docs/specs/jira.md; JSY-4, docs/specs/azure-boards.md).
 *
 * - Before somebody presses **Start** it is a test: the list says what would be sent, and nothing is.
 * - **Start** asks for a sign-in that may write, with the reason, and nowhere before: a token, or in Azure DevOps also an
 *   application. One that is stored already is used again. What somebody typed is forgotten when the question closes.
 * - **Stop** asks nothing: it counts before the next change is sent, and both sides stay as they are.
 * - What the tracker refused stands here with its words, a link to the work item, and **Try again**.
 *
 * `SyncPage.tsx` reads the settings and sends the requests; the lists are read here.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { WORK_ITEM_TICKET_FIELDS, type TrackerChanges, type TrackerChangeToSend, type TrackerSendingBody, type TrackerSync, type WorkItemPriority } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDate, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { CredentialFields } from '../../settings/pages/ConnectionParts'
import { connectionProblem, emptyForm, hasProblems, writerBody, writerProblems, type ConnectionField, type FormProblems } from '../../settings/pages/connection-model'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { FIELD_KEYS, PRIORITY_KEYS } from '../items/model'
import { TicketLink, ticketProblemWords } from '../items/ticket'
import { TONES } from '../knowledge/model'
import { whenWords } from '../knowledge/sources-model'
import { workItemPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { Section } from './parts'
import { sendingProblem, syncProblem } from './sync-model'
import { useTrackerWords } from './words'

/** Rows of a list at first, and with each press of the button below it. */
export const ROWS = 10

export interface SyncSendingProps {
  orgId: string
  orgSlug: string
  projectKey: string
  view: TrackerSync
  client: SpecsClient
  busy: boolean
  locale: string
  now: number
  /** Changes whenever the settings were read: the lists are read again then. */
  readAt: number
  onAskStart(): void
  onStop(forget: boolean): void
  onRetry(): void
}

export function SyncSending({ orgId, orgSlug, projectKey, view, client, busy, locale, now, readAt, onAskStart, onStop, onRetry }: SyncSendingProps) {
  const { t } = useTrackerWords(view.tracker.kind)
  const { sending, tracker } = view
  const [lists, setLists] = useState<TrackerChanges | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const turn = useRef(0)
  const read = useCallback(async () => {
    const mine = ++turn.current
    try {
      const found = await client.call('specs.trackerSending.changes', { params: { orgId, trackerId: tracker.id } })
      if (mine !== turn.current) return
      setLists(found)
      setProblem(null)
    } catch (error) {
      if (mine === turn.current) setProblem(syncProblem(error))
    }
  }, [client, orgId, tracker.id])
  useEffect(() => {
    if (view.on) void read()
    return () => {
      turn.current += 1
    }
  }, [read, readAt, view.on])

  const usable = view.canManage && tracker.state !== 'disconnected'
  const sends = WORK_ITEM_TICKET_FIELDS.filter((field) => view.owners[field] === 'nexgile')
  const count = (n: number) => ({ count: n, number: formatNumber(n, { locale }) })
  const stuck = view.on && sending.on ? sendingProblem(sending) : null
  const button = (name: string, label: string, press: () => void, danger = false) => (
    <SecondaryButton className={`min-h-9 w-fit ${danger ? '!text-destructive hover:!bg-destructive-tint' : ''}`} disabled={busy} onClick={press} data-sync-sending-action={name}>{label}</SecondaryButton>
  )
  const writer = sending.writer && (
    <p data-sync-writer="">
      {t('specs.trackers.sync.sending.writer', { name: sending.writer.setBy ?? t('specs.workItems.formerMember'), when: whenWords(sending.writer.setAt, now, locale) })}
      {sending.writer.expiresAt && <> {t('specs.trackers.sync.sending.writerEnds', { date: formatDate(sending.writer.expiresAt, { locale }) })}</>}
    </p>
  )
  const forget = sending.writer && button('forget', t('specs.trackers.sync.sending.forget'), () => onStop(true), true)
  const itemLink = (item: { key: string; title: string }) => <ShellLink href={workItemPath(orgSlug, projectKey, item.key)} className="inline-flex min-h-6 items-center underline underline-offset-2 wrap-anywhere">{t('specs.trackers.sync.sending.item', { key: item.key, title: item.title })}</ShellLink>

  return (
    <Section name="sending" title={t('specs.trackers.sync.sending.title')} help={t('specs.trackers.sync.sending.help')}>
      {!view.on ? (
        <div className="flex min-w-0 flex-col gap-2 text-label-sm">
          <p>{t('specs.trackers.sync.sending.errors.syncOff')}</p>
          {/* turning the sync off keeps the sign-in: it is said, and can be deleted, all the same */}
          {writer}
          {usable && forget}
        </div>
      ) : (
        <>
          {!sending.enabled && <Notice tone="info">{t('specs.trackers.sync.sending.off')}</Notice>}
          <div className="flex min-w-0 flex-col gap-2 text-label-sm">
            <p className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-caption ${TONES[sending.on ? (stuck && !stuck.waits ? 'bad' : 'good') : 'neutral']}`} data-sync-sending={sending.on ? 'on' : 'test'}>{t(sending.on ? 'specs.trackers.sync.sending.isOn' : 'specs.trackers.sync.sending.isTest')}</span>
              <span>{sending.sentAt ? t('specs.trackers.sync.sending.sentAt', { when: whenWords(sending.sentAt, now, locale) }) : t('specs.trackers.sync.sending.neverSent')}</span>
            </p>
            {stuck && <Notice {...(stuck.waits ? { tone: 'info' as const } : {})}><span data-sync-sending-problem={sending.problem}>{t(stuck.key, { when: sending.waitsUntil ? whenWords(sending.waitsUntil, now, locale) : '' })}</span></Notice>}
            <p data-sync-sends="">{sends.length > 0 ? t('specs.workItems.ticket.sends', { fields: formatList(sends.map((field) => t(FIELD_KEYS[field] as string)), { locale }) }) : t('specs.trackers.sync.sending.noField')}</p>
            {sending.on && sending.waiting > 0 && <p data-sync-waiting={sending.waiting}>{t('specs.trackers.sync.sending.waiting', count(sending.waiting))}</p>}
            {writer}
          </div>

          {usable && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {sending.on ? button('stop', t('specs.trackers.sync.sending.stop'), () => onStop(false)) : sending.enabled && view.enabled && <PrimaryButton className="min-h-9" disabled={busy} onClick={onAskStart} data-sync-sending-action="start">{t('specs.trackers.sync.sending.start')}</PrimaryButton>}
              {sending.on && sending.enabled && stuck && !stuck.waits && button('token', t('specs.trackers.sync.sending.replace'), onAskStart)}
              {forget}
            </div>
          )}

          {problem && <SpecsProblemNotice problem={problem} onRetry={() => void read()} />}
          {lists && (
            <>
              <List name="changes" title={t(sending.on ? 'specs.trackers.sync.sending.waits' : 'specs.trackers.sync.sending.would')} none={t(sending.on ? 'specs.trackers.sync.sending.nothingWaits' : 'specs.trackers.sync.sending.nothingWould')} more={lists.moreChanges} rows={lists.changes.map((change) => ({
                id: `${change.ticket.key} ${change.field}`,
                about: <>{itemLink(change.item)} <TicketLink ticket={change.ticket}>{change.ticket.key}</TicketLink></>,
                words: <>{changeWords(change, locale, t)}{change.putsBack && <span className="text-foreground/70"> {t('specs.trackers.sync.sending.putsBack')}</span>}</>,
              }))} />
              {lists.problems.length > 0 && (
                <List name="problems" title={t('specs.trackers.sync.sending.refused')} none="" more={lists.moreProblems} rows={lists.problems.map((p) => {
                  const words = ticketProblemWords(p.ticket, p, locale, t)
                  return { id: `${p.ticket.key} ${p.field} ${p.code}`, about: <>{itemLink(p.item)} <TicketLink ticket={p.ticket}>{p.ticket.key}</TicketLink></>, words: t(words.key, words.values) }
                })}>
                  {usable && sending.on && sending.enabled && lists.problems.some((p) => sends.includes(p.field)) && button('retry', t('specs.trackers.sync.sending.tryAll'), onRetry)}
                </List>
              )}
            </>
          )}
        </>
      )}
    </Section>
  )
}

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
  const [shown, setShown] = useState(ROWS)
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
      {left > 0 && <SecondaryButton className="min-h-9 w-fit" onClick={() => setShown((n) => n + ROWS)} data-sync-list-more={name}>{t('specs.trackers.sync.morePeople', { count: left, number: formatNumber(left, { locale: i18n.language || 'en' }) })}</SecondaryButton>}
      {left <= 0 && more && <p className="text-caption text-foreground/70">{t('specs.trackers.sync.sending.more', { number: formatNumber(rows.length, { locale: i18n.language || 'en' }) })}</p>}
      {children}
    </div>
  )
}

const TOKEN_KEYS: Readonly<Record<TrackerSync['tracker']['kind'], string>> = {
  jira_cloud: 'specs.trackers.sync.sending.tokenCloud',
  jira_datacenter: 'specs.trackers.sync.sending.tokenDataCenter',
  azure_devops: 'specs.trackers.sync.sending.tokenAzure',
}
/** The fields of a sign-in, in the order they stand in. */
const CREDENTIAL_ORDER = ['tenant', 'clientId', 'token', 'secret', 'certificate', 'privateKey', 'ends'] as const satisfies readonly ConnectionField[]

/** The question before the first change is sent: why a second sign-in is needed, and what happens then. `onStart` throws what the server refuses. */
export function StartSendingDialog({ view, locale, onStart, onClose }: { view: TrackerSync; locale: string; onStart(body: TrackerSendingBody): Promise<void>; onClose(): void }) {
  const { t } = useTrackerWords(view.tracker.kind)
  const id = useId()
  const { kind } = view.tracker
  const { writer } = view.sending
  const [form, setForm] = useState(() => emptyForm(kind))
  /** Whether a sign-in is typed here: always the first time, and where the one that is stored works no more. */
  const [asks, setAsks] = useState(writer === null || (sendingProblem(view.sending)?.waits === false))
  const [left, setLeft] = useState<ReadonlySet<ConnectionField>>(new Set())
  const [refused, setRefused] = useState<FormProblems>({})
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const mine = writerProblems(form, new Date())
  const problems: FormProblems = { ...Object.fromEntries(Object.entries(mine).filter(([field]) => left.has(field as ConnectionField))), ...refused }
  const sends = WORK_ITEM_TICKET_FIELDS.filter((field) => view.owners[field] === 'nexgile')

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
      const { fieldProblems } = connectionProblem(error, form)
      if (fieldProblems && CREDENTIAL_ORDER.some((field) => fieldProblems[field])) {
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
          {asks && <p>{t('specs.trackers.sync.sending.tokenWhy')}</p>}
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
      ) : (
        <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm">
          <p data-sync-start-stored="">{t('specs.trackers.sync.sending.stored', { name: writer?.setBy ?? t('specs.workItems.formerMember') })}</p>
          <SecondaryButton className="min-h-9" disabled={busy} onClick={() => setAsks(true)} data-sync-start-other="">{t('specs.trackers.sync.sending.other')}</SecondaryButton>
        </div>
      )}
      {problem && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
