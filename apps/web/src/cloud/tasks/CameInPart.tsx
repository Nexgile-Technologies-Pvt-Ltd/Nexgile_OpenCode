/**
 * What came in for a scheduled task from outside (AUT-1), at the right of its page: the last ten messages, what became of each, and why
 * those that wait do. A press on one shows what it held; **Show all** has the ones of the last 30 days, with a search. What the check of the task was not
 * sure about is answered here with **Run** or **Skip**, and what it skipped can be run all the same (AUT-4).
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, Hourglass, MessageCircleQuestion } from 'lucide-react'
import { TASK_MESSAGE_STATES, TASK_START_LIMITS, type TaskCheck, type TaskMessage, type TaskMessageState, type TaskOverview } from '@nexgile/platform-client'
import type { HostTaskRun } from '@/host/types'
import { Info_Alert, Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useRegisterModal } from '@/context/ModalContext'
import { toast } from '@/lib/host-toast'
import { activeLanguage, dateTimeFormat, formatDateTime, formatDollars, formatRelative } from '../../format'
import { serverNow } from '../../server-clock'
import { codeOf } from '../../shell/errors'
import type { TaskPartProps } from './AddressPart'
import { NotYet } from './AddressPart'
import { Problem, StateChip, useChange } from './parts'
import { useOnce, useTaskPage } from './task-page'
import { goesByItself, REASONS, stateOf, STATES, taskProblem, WAITS } from './task-words'
import { whyWords } from './triggers/trigger-words'
import { useMessages } from './use-messages'
import { checkedWords, isByCheck, isSaid } from './check/check-words'
import { useDrawnEachMinute } from '../../shell/use-now'

type OpenRun = (run: HostTaskRun) => void

export function CameInPart({ client, place, store, onOpenRun }: TaskPartProps & { onOpenRun: OpenRun }) {
  const { t } = useTranslation()
  const page = useTaskPage(store)
  const { overview } = page
  const [open, setOpen] = useState<TaskMessage | 'all' | 'asking' | null>(null)
  const more = overview !== null && (overview.more || overview.messages.length > 0)
  // those that stand among the last ten have their buttons there
  const asking = overview?.check?.asking ?? 0
  const asks = asking > (overview?.messages.filter((m) => m.state === 'asking').length ?? 0) ? asking : 0
  return (
    <Info_Section
      title={t('cloud.taskStarts.cameIn.title')}
      actions={more && <Button size="sm" variant="ghost" onClick={() => setOpen('all')} data-task-messages-all="">{t('cloud.taskStarts.cameIn.all')}</Button>}
    >
      <div data-task-came-in={page.state}>
        {!overview ? (
          <div className="px-3.5 py-3"><NotYet page={page} onAgain={() => void store.refresh()} /></div>
        ) : (
          <>
            {overview.waiting && <Waits waiting={overview.waiting} />}
            {overview.check?.waitsFor && <ChecksWait check={overview.check} />}
            {asks > 0 && <Asks count={asks} onShow={() => setOpen('asking')} />}
            {page.error !== null && <div className="px-3.5 pt-3"><Problem problem={taskProblem(page.error)} /></div>}
            {overview.messages.length === 0 ? (
              <p className="px-3.5 py-3 text-label text-secondary" data-task-messages-none="">{t(overview.address || overview.triggers.length > 0 ? 'cloud.taskStarts.cameIn.none' : 'cloud.taskStarts.cameIn.noStart')}</p>
            ) : (
              <MessageList messages={overview.messages} client={client} place={place} mayRun={overview.may.run} onChanged={() => void store.refresh()} onOpen={setOpen} onOpenRun={onOpenRun} />
            )}
          </>
        )}
      </div>
      {(open === 'all' || open === 'asking') && <AllMessages client={client} place={place} store={store} first={open === 'asking' ? 'asking' : ''} may={overview?.may ?? { run: false, manage: false }} onOpenRun={onOpenRun} onClose={() => setOpen(null)} />}
      {open !== null && typeof open !== 'string' && <MessageDialog client={client} place={place} store={store} message={open} onOpenRun={onOpenRun} onClose={() => setOpen(null)} />}
    </Info_Section>
  )
}

function Waits({ waiting }: { waiting: NonNullable<TaskOverview['waiting']> }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  return (
    <div className="px-3.5 pt-3">
      <Info_Alert variant={goesByItself(waiting.reason) ? 'warning' : 'info'} inline icon={<Hourglass aria-hidden />} role="status" data-task-waits={waiting.reason}>
        <Info_Alert.Title>{t('cloud.taskStarts.wait.title', { count: waiting.count })}</Info_Alert.Title>
        <Info_Alert.Description>{t(WAITS[waiting.reason])}</Info_Alert.Description>
        <Info_Alert.Description>{t('cloud.taskStarts.wait.since', { when: formatRelative(waiting.since), hours: TASK_START_LIMITS.waitingHours })}</Info_Alert.Description>
      </Info_Alert>
    </div>
  )
}

/** Messages that wait for the answer of a model: what it waits for, because nobody sees that at the messages. */
function ChecksWait({ check: { waiting, waitsFor } }: { check: TaskCheck }) {
  const { t } = useTranslation()
  if (waiting === 0 || waitsFor === null) return null
  return (
    <div className="px-3.5 pt-3">
      <Info_Alert variant="warning" inline icon={<Hourglass aria-hidden />} role="status" data-task-check-waits={waitsFor}>
        <Info_Alert.Title>{t('cloud.taskStarts.check.wait.title', { count: waiting })}</Info_Alert.Title>
        <Info_Alert.Description>{t(waitsFor === 'budget' ? 'cloud.taskStarts.check.wait.budget' : 'cloud.taskStarts.check.wait.modelAway', { hours: TASK_START_LIMITS.waitingHours })}</Info_Alert.Description>
      </Info_Alert>
    </div>
  )
}

function Asks({ count, onShow }: { count: number; onShow(): void }) {
  const { t } = useTranslation()
  return (
    <div className="px-3.5 pt-3">
      <Info_Alert variant="info" inline icon={<MessageCircleQuestion aria-hidden />} role="status" data-task-asks={count}>
        <Info_Alert.Title>{t('cloud.taskStarts.check.asks.title', { count })}</Info_Alert.Title>
        <Info_Alert.Description>{t('cloud.taskStarts.check.asks.text')}</Info_Alert.Description>
        <Button size="sm" variant="secondary" className="mt-1.5 self-start" onClick={onShow} data-task-asks-show="">{t('cloud.taskStarts.check.asks.show')}</Button>
      </Info_Alert>
    </div>
  )
}

/** The time alone for today, the day too for the days before. */
function whenShort(at: string): string {
  const [day, today] = [new Date(at), new Date(serverNow())]
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
  return dateTimeFormat(activeLanguage(), day.toDateString() === today.toDateString() ? time : { month: 'short', day: 'numeric', ...time }).format(day)
}

interface Deciding extends Pick<TaskPartProps, 'client' | 'place'> {
  mayRun: boolean
  /** Something was decided: `message` as it stands now, or a new one stands at the top of the list. */
  onChanged(message?: TaskMessage): void
}

function MessageList({ messages, onOpen, onOpenRun, ...deciding }: Deciding & { messages: readonly TaskMessage[]; onOpen(message: TaskMessage): void; onOpenRun: OpenRun }) {
  const { t } = useTranslation()
  return (
    <ul className="@container divide-y divide-separator" aria-label={t('cloud.taskStarts.cameIn.title')}>
      {messages.map((message) => (
        <MessageRow key={message.id} message={message} onOpen={() => onOpen(message)} onOpenRun={onOpenRun} {...deciding} />
      ))}
    </ul>
  )
}

const titleOf = (message: TaskMessage, t: (key: string, values?: Record<string, unknown>) => string): string => message.title ?? t('cloud.taskStarts.cameIn.untitled')

/** The words of its trigger name the person who may not write (AUT-3), so the reason is said. */
const saysWhoMayNot = ({ reason, trigger }: TaskMessage): boolean => reason === 'no_write_access' && trigger?.why.some(({ filter, found }) => filter === 'requireWriteAccess' && found.length > 0) === true

/** What stands under its first words: its number, how often it came, where it was started again from, why it was not taken. */
function useAbout(message: TaskMessage): string[] {
  const { t } = useTranslation()
  return [
    ...(message.number !== null ? [t('cloud.taskStarts.cameIn.number', { number: message.number })] : []),
    ...(message.againOf !== null ? [message.againBy?.name ? t('cloud.taskStarts.cameIn.againBy', { number: message.againOf, name: message.againBy.name }) : t('cloud.taskStarts.cameIn.again', { number: message.againOf })] : []),
    ...(message.times > 1 ? [t('cloud.taskStarts.cameIn.times', { count: message.times })] : []),
    // which of the task's triggers it came through, and what of it matched (AUT-2)
    ...(message.trigger ? whyWords(message.trigger, t) : []),
    // what the check of the task said of it, and who decided otherwise (AUT-4)
    ...checkedWords(message, t),
    ...(message.reason && !saysWhoMayNot(message) && !isSaid(message) ? [message.detail ?? t(REASONS[message.reason])] : []),
  ]
}

/** What stands under a message's first words. Some of it is the word of a tool or a model: each keeps its own direction. */
const About = ({ about }: { about: readonly string[] }) => about.map((one, i) => <span key={i}>{i > 0 && ' · '}<bdi>{one}</bdi></span>)

/** One that the check skipped, and that nobody ran all the same yet. */
const wasSkipped = ({ state, reason, check, hasContent }: TaskMessage): boolean => state === 'skipped' && isByCheck(reason) && check?.decidedAt === null && hasContent

function MessageRow({ message, client, place, mayRun, onChanged, onOpen, onOpenRun }: Deciding & { message: TaskMessage; onOpen(): void; onOpenRun: OpenRun }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { key, tone } = stateOf(message)
  const about = useAbout(message)
  const words = useRef<HTMLButtonElement>(null)
  const { problem, busy, decide, again } = useDeciding({ client, place, onChanged }, message)
  const { run } = message
  const name = titleOf(message, t)
  /** The button that was pressed goes with the question. */
  const back = () => words.current?.focus()
  return (
    <li className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 pr-2 @sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]" data-task-message={message.number ?? 'refused'} data-task-message-state={message.state}>
      {/* its state stands beside its words, and below them where the column is narrow */}
      <button ref={words} type="button" className="col-span-2 grid min-h-11 min-w-0 grid-cols-subgrid items-start gap-y-1 py-2 pl-3.5 text-left hover:bg-fill-hover @sm:col-span-3" onClick={onOpen}>
        <time dateTime={message.receivedAt} title={formatDateTime(message.receivedAt)} className="pt-px text-label-sm text-secondary tabular-nums">{whenShort(message.receivedAt)}</time>
        <span className="min-w-0">
          <span className="line-clamp-2 text-label text-foreground [overflow-wrap:anywhere]"><bdi>{name}</bdi></span>
          {about.length > 0 && <span className="block text-label-sm text-secondary [overflow-wrap:anywhere]"><About about={about} /></span>}
        </span>
        <span className="col-start-2 @sm:col-start-3"><StateChip tone={tone}>{t(key)}</StateChip></span>
      </button>
      {run ? (
        <IconButton size="sm" className="-ml-2 self-center" icon={<ArrowUpRight aria-hidden />} aria-label={t('cloud.taskStarts.cameIn.openRunOf', { number: message.number })} onClick={() => onOpenRun(run)} data-task-open-run="" />
      ) : (
        <span aria-hidden className="-ml-2 size-control-sm" />
      )}
      {mayRun && (message.state === 'asking' || wasSkipped(message)) && (
        <div className="col-start-2 -col-end-1 flex min-w-0 flex-wrap items-center gap-2 pb-2.5" data-task-message-asks="">
          {message.state === 'asking' ? (
            <>
              <Button size="sm" variant="secondary" disabled={busy} aria-busy={busy || undefined} aria-label={t('cloud.taskStarts.check.runOf', { name })} onClick={() => decide(true, back)} data-task-decide="run">{t('cloud.taskStarts.check.run')}</Button>
              <Button size="sm" variant="ghost" disabled={busy} aria-label={t('cloud.taskStarts.check.skipOf', { name })} onClick={() => decide(false, back)} data-task-decide="skip">{t('cloud.taskStarts.check.skip')}</Button>
            </>
          ) : (
            <Button size="sm" variant="link" className="min-h-6 pointer-coarse:min-h-8" disabled={busy} aria-busy={busy || undefined} aria-label={t('cloud.taskStarts.check.runAnywayOf', { name })} onClick={() => again(back)} data-task-anyway="">{t('cloud.taskStarts.check.runAnyway')}</Button>
          )}
          <Problem problem={problem} />
        </div>
      )}
    </li>
  )
}

/** Somebody says whether a message starts a run, or starts one that did not. Somebody else may have said so already: the list then shows what holds. */
function useDeciding({ client, place, onChanged }: Omit<Deciding, 'mayRun'>, message: Pick<TaskMessage, 'id'>) {
  const { t } = useTranslation()
  const change = useChange()
  const params = { ...place, messageId: message.id }
  const onFailed = (error: unknown) => {
    if (codeOf(error) === 'conflict' || codeOf(error) === 'not_found') onChanged()
  }
  return {
    ...change,
    decide: (run: boolean, onDone?: () => void) =>
      void change.run(async () => {
        onChanged((await client.call('tasks.messages.decide', { params, body: { run } })).message)
        onDone?.()
      }, onFailed),
    again: (onDone?: () => void) =>
      void change.run(async () => {
        const { message: next } = await client.call('tasks.messages.again', { params, body: {} })
        toast.success(t('cloud.taskStarts.cameIn.startedAgain', { number: next.number }))
        onChanged()
        onDone?.()
      }, onFailed),
  }
}

/** The ones of 30 days, 50 at a time. */
function AllMessages({ client, place, store, may, first, onOpenRun, onClose }: TaskPartProps & { may: TaskOverview['may']; first: TaskMessageState | ''; onOpenRun: OpenRun; onClose(): void }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [state, setState] = useState<TaskMessageState | ''>(first)
  const [open, setOpen] = useState<TaskMessage | null>(null)
  const list = useMessages(client, place, q, state)
  useRegisterModal(open === null, onClose)
  const isSearch = q.trim() !== '' || state !== ''
  const onChanged = (next?: TaskMessage) => {
    void store.refresh()
    if (next) list.put(next)
    else list.again()
  }
  return (
    <>
      <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
        <DialogContent scrollBody className="h-[85vh] max-h-[85vh] sm:max-w-2xl" data-task-dialog="messages">
          <DialogHeader>
            <DialogTitle>{t('cloud.taskStarts.cameIn.title')}</DialogTitle>
            <DialogDescription>{t('cloud.taskStarts.cameIn.allText', { days: TASK_START_LIMITS.days, contents: TASK_START_LIMITS.contents })}</DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-wrap gap-2" role="search">
            <Input type="search" className="min-w-0 flex-1 basis-48" value={q} maxLength={200} placeholder={t('cloud.taskStarts.cameIn.find')} aria-label={t('cloud.taskStarts.cameIn.find')} onChange={(event) => setQ(event.target.value)} data-task-messages-find="" />
            <select className="h-control min-w-0 rounded-md border border-[color:var(--border-control)] bg-raised px-2.5 text-label text-foreground" value={state} aria-label={t('cloud.taskStarts.cameIn.stateFilter')} onChange={(event) => setState(event.target.value as TaskMessageState | '')} data-task-messages-state="">
              <option value="">{t('cloud.taskStarts.cameIn.everyState')}</option>
              {TASK_MESSAGE_STATES.map((one) => <option key={one} value={one}>{t(STATES[one].key)}</option>)}
            </select>
          </div>
          <DialogBody>
            <div className="-mx-3.5" aria-busy={list.isLoading || undefined}>
              {list.messages.length > 0 && <MessageList messages={list.messages} client={client} place={place} mayRun={may.run} onChanged={onChanged} onOpen={setOpen} onOpenRun={(run) => { onClose(); onOpenRun(run) }} />}
              <div className="flex flex-col items-start gap-2 px-3.5 py-3">
                {list.isLoading && list.messages.length === 0 && <p role="status" className="text-label-sm text-secondary">{t('cloud.taskStarts.loading')}</p>}
                {!list.isLoading && list.error === null && list.messages.length === 0 && <p role="status" className="text-label text-secondary">{t(isSearch ? 'cloud.taskStarts.cameIn.notFound' : 'cloud.taskStarts.cameIn.none')}</p>}
                {list.error !== null && (
                  <>
                    <Problem problem={taskProblem(list.error)} />
                    <Button size="sm" variant="secondary" onClick={list.again}>{t('cloud.taskStarts.tryAgain')}</Button>
                  </>
                )}
                {list.error === null && list.hasMore && <Button size="sm" variant="secondary" disabled={list.isLoading} aria-busy={list.isLoading || undefined} onClick={list.more} data-task-messages-more="">{t(list.isLoading ? 'cloud.taskStarts.loading' : 'cloud.taskStarts.cameIn.more')}</Button>}
              </div>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
      {open && <MessageDialog client={client} place={place} store={store} message={open} may={may} onOpenRun={(run) => { onClose(); onOpenRun(run) }} onClose={() => setOpen(null)} onChanged={onChanged} />}
    </>
  )
}

function MessageDialog({ client, place, store, message, may, onOpenRun, onClose, onChanged }: TaskPartProps & { message: TaskMessage; may?: TaskOverview['may']; onOpenRun: OpenRun; onClose(): void; onChanged?(message?: TaskMessage): void }) {
  const { t } = useTranslation()
  const { overview } = useTaskPage(store)
  const [held, setHeld] = useState<Awaited<ReturnType<typeof read>> | null>(null)
  const change = useDeciding({ client, place, onChanged: (next) => { void store.refresh(); onChanged?.(next) } }, message)
  const reading = useChange()
  function read() {
    return client.call('tasks.messages.read', { params: { ...place, messageId: message.id } })
  }
  const load = () => void reading.run(async () => setHeld(await read()))
  useOnce(load)
  useRegisterModal(true, onClose)

  // it goes on while the dialog is open: the list behind it has its newest state
  const now = overview?.messages.find((m) => m.id === message.id) ?? held?.message ?? message
  const { key, tone } = stateOf(now)
  const about = useAbout(now)
  const { run } = now
  const mayRun = (may ?? overview?.may)?.run === true
  const canStart = mayRun && now.hasContent && now.number !== null && !['checking', 'asking', 'waiting'].includes(now.state)
  const asks = mayRun && now.state === 'asking'
  const isOff = overview?.task.enabled === false
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent scrollBody className="max-h-[85vh] sm:max-w-2xl" data-task-dialog="message">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]"><bdi>{titleOf(now, t)}</bdi></DialogTitle>
          <DialogDescription><About about={[formatDateTime(now.receivedAt), ...about]} /></DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-secondary">
            <StateChip tone={tone}>{t(key)}</StateChip>
            {now.spentUsd !== null && <span>{t('cloud.taskStarts.cameIn.cost', { amount: formatDollars(now.spentUsd) })}</span>}
            {now.lastCameAt && <span>{t('cloud.taskStarts.cameIn.lastCame', { when: formatDateTime(now.lastCameAt) })}</span>}
          </div>
          {held === null ? (
            reading.problem ? (
              <div className="flex flex-col items-start gap-2">
                <Problem problem={reading.problem} />
                <Button size="sm" variant="secondary" onClick={load}>{t('cloud.taskStarts.tryAgain')}</Button>
              </div>
            ) : (
              <p role="status" className="text-label-sm text-secondary">{t('cloud.taskStarts.loading')}</p>
            )
          ) : held.content === null ? (
            <p className="text-label text-secondary" data-task-content="gone">{t(now.number === null ? 'cloud.taskStarts.cameIn.notKept' : 'cloud.taskStarts.cameIn.contentGone', { contents: TASK_START_LIMITS.contents })}</p>
          ) : held.content.text === '' ? (
            <p className="text-label text-secondary" data-task-content="empty">{t('cloud.taskStarts.cameIn.empty')}</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="text-label-sm text-secondary">{t('cloud.taskStarts.cameIn.hidden')}</p>
              <pre tabIndex={0} aria-label={t('cloud.taskStarts.cameIn.content')} className="max-h-[45vh] min-w-0 overflow-auto rounded-md bg-fill-hover p-3 font-mono text-mono-ui whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]" data-task-content={held.content.kind}>{held.content.text}</pre>
            </div>
          )}
          {(canStart || asks) && isOff && <p className="text-label-sm text-secondary">{t('cloud.taskStarts.problem.taskOff')}</p>}
          <Problem problem={change.problem} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
          {run && <Button variant="secondary" onClick={() => { onClose(); onOpenRun(run) }} data-task-open-run="">{t('cloud.taskStarts.cameIn.openRun')}</Button>}
          {canStart && <Button variant="primary" disabled={change.busy || isOff} aria-busy={change.busy || undefined} onClick={() => change.again(onClose)} data-task-again="">{t(change.busy ? 'cloud.taskStarts.cameIn.starting' : wasSkipped(now) ? 'cloud.taskStarts.check.runAnyway' : 'cloud.taskStarts.cameIn.startAgain')}</Button>}
          {asks && (
            <>
              <Button variant="secondary" disabled={change.busy} onClick={() => change.decide(false, onClose)} data-task-decide="skip">{t('cloud.taskStarts.check.skip')}</Button>
              <Button variant="primary" disabled={change.busy || isOff} aria-busy={change.busy || undefined} onClick={() => change.decide(true, onClose)} data-task-decide="run">{t('cloud.taskStarts.check.run')}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
