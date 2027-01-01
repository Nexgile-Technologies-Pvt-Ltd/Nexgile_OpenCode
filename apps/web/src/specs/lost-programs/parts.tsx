/** The pieces of the page of a program whose source is lost (DBR-10): the agent's session, what is still to be looked at, a screen, the questions. */
import { useKeptOpen } from '../../shell/kept-place'
import { SPECS_LIST as LIST } from '../components/specs-styles'
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Check, ChevronDown, CircleDashed, Eye, EyeOff, Hourglass, ImageOff, MessageCircleQuestion, Pencil, Play, Plus, Sparkles, Square, Trash2, X } from 'lucide-react'
import { isAttachmentVideoType, type AttachmentSummary, type LostProgram, type ProgramNote, type ProgramScreenJson, type ProgramTryJson, type WantedThingJson } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useProjectWorkInLine } from '../../cloud/line/JobInLine'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { JobTrouble } from '../agent/JobTrouble'
import { MostCost, useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { useLastWords } from '../hooks/last-words'
import { usd } from '../tests/agent-run'
import { AgentRunProblemNotice } from '../tests/RunWithAgent'
import { FIELD_KIND_KEYS, lostProblem, marksOf, sessionLive, sessionWords, WANTED_ACTION_KEYS, wantedWords, type LostProblem, type Mark } from './model'

export const PANEL = `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 text-label-sm sm:p-5`
export const HEADING = 'text-label-lg font-semibold'
const SMALL = 'h-9 gap-1.5 px-2'
const BADGE = 'inline-flex w-fit min-w-0 shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-label-sm font-normal'
const NOTE = 'border border-info/50 bg-info-tint'
const QUIET = 'border border-border text-foreground/80'
const ICON = 'size-3.5 shrink-0'

/** One request at a time; its problem stays until the next, and nothing is set once its place is gone. */
export function useChange(onStale: () => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<LostProblem | null>(null)
  const running = useRef(false)
  const { open, failed } = useLastWords()
  async function run(action: () => Promise<void>, onError?: (error: unknown) => void) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    failed(null)
    try {
      await action()
    } catch (error) {
      const found = lostProblem(error)
      if (open.current) {
        setProblem(found)
        onError?.(error)
      }
      failed(found, error)
      if (found.stale) onStale()
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, run, clear: () => setProblem(null) }
}

export function LostProblemNotice({ problem, orgSlug }: { problem: LostProblem | null; orgSlug: string }) {
  if (problem?.network || problem?.setupAi) return <div data-specs-problem={problem.key}><AgentRunProblemNotice problem={problem} orgSlug={orgSlug} /></div>
  return <SpecsProblemNotice problem={problem} />
}

/** By its word and its sign, never by colour alone. */
function Badge({ icon: Icon, look, name, children }: { icon: typeof Check; look: string; name: string; children: ReactNode }) {
  return <span className={`${BADGE} ${look}`} data-lost-badge={name}><Icon aria-hidden="true" className={ICON} />{children}</span>
}
function MarkBadge({ mark }: { mark: Mark }) {
  const { t } = useTranslation()
  if (mark === null) return null
  return mark === 'missing' ? <Badge icon={EyeOff} look={NOTE} name="missing">{t('specs.lostPrograms.mark.missing')}</Badge> : <Badge icon={Sparkles} look={QUIET} name="new">{t('specs.lostPrograms.mark.new')}</Badge>
}

// ── the agent ───────────────────────────────────────────────────────────────

/** Whether the agent may go through it, where it is, and how its last time ended. */
export function SessionPanel({ projectId, program, busy, onStart, onStop, onChanged }: { projectId?: string; program: Pick<LostProgram, 'id' | 'kind' | 'session' | 'mayStart' | 'mostUsd' | 'mayEdit' | 'onProduction' | 'enabled'>; busy: boolean; onStart(): void; onStop(): void; /** The agent was taken out of the line: the page reads again. */ onChanged?: () => void }) {
  const { t } = useTranslation()
  const { session } = program
  const live = sessionLive(session)
  const waits = useProjectWorkInLine({ projectId: projectId ?? '', work: projectId && session?.status === 'queued' ? { type: 'program', projectId, programId: program.id, sessionId: session.id } : null, ...(onChanged ? { onChanged } : {}) })
  const isUnpriced = useWithoutPrice(projectId ?? null)
  const words = session && sessionWords(session)
  return (
    <section aria-labelledby="lost-agent" className={PANEL} data-lost-session={session?.status ?? 'none'}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl flex-1 basis-64">
          <h2 id="lost-agent" className={HEADING}>{t('specs.lostPrograms.session.title')}</h2>
          <p className="text-foreground/70">{t(program.kind === 'web' ? 'specs.lostPrograms.session.text' : 'specs.lostPrograms.session.textPictures')}</p>
          {!live && program.mayStart && (isUnpriced || program.mostUsd !== undefined) && <p className="text-foreground/70">{isUnpriced ? <WithoutPrice of="cost" /> : <MostCost usd={program.mostUsd!} />}</p>}
        </div>
        {live && program.mayEdit && !waits.card && <SecondaryButton className="gap-2" disabled={busy} onClick={onStop} data-lost-stop=""><Square aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.session.stop')}</SecondaryButton>}
        {!live && program.mayStart && <PrimaryButton className="gap-2" disabled={busy} aria-disabled={busy} onClick={onStart} data-lost-start=""><Bot aria-hidden="true" className="size-4 shrink-0" />{t(session ? 'specs.lostPrograms.session.again' : 'specs.lostPrograms.session.start')}</PrimaryButton>}
      </div>
      {program.enabled && program.mayEdit && !live && !program.mayStart && program.kind === 'web' && !program.onProduction && <p className="text-foreground/70" data-lost-no-start="">{t('specs.lostPrograms.session.notNow')}</p>}
      {waits.card}
      {waits.live}
      <div role="status" className="empty:hidden">
        {session && words && !waits.card && (
          <div className={`flex min-w-0 flex-col gap-0.5 rounded-md px-3 py-2 ${session.status === 'done' || live ? 'border border-border bg-foreground/[0.03]' : NOTE}`} data-lost-session-said={session.error ?? session.status}>
            <p>{t(words.key, words.values)}</p>
            <p className="text-foreground/70">
              {t('specs.lostPrograms.session.found', { screens: t('specs.lostPrograms.screens', { count: session.screens, formatted: formatNumber(session.screens) }), tries: t('specs.lostPrograms.tries', { count: session.tries, formatted: formatNumber(session.tries) }) })}
              {(session.costUsd > 0 || session.status === 'done') && ` ${session.costUsd > 0 ? t('specs.lostPrograms.session.costs', { cost: usd(session.costUsd) }) : t('specs.lostPrograms.session.costUnknown')}`}
              {` ${t(session.startedBy?.name ? 'specs.lostPrograms.session.startedBy' : 'specs.lostPrograms.session.startedAt', { name: session.startedBy?.name ?? '', time: formatDateTime(session.createdAt) })}`}
            </p>
          </div>
        )}
      </div>
      {projectId && session?.status === 'failed' && <JobTrouble projectId={projectId} errorCode={session.error} at={session.createdAt} />}
    </section>
  )
}

// ── what is still to be looked at ───────────────────────────────────────────

const FIRST = 15

/** What the screens leave open, and what people want looked at; each can be done or set aside. */
export function WantedPanel({ program, busy, onDo, onAside, onWish, onNote, onBack }: {
  program: Pick<LostProgram, 'wanted' | 'wantedInAll' | 'notes' | 'screens' | 'mayEdit'>
  busy: boolean
  onDo(w: WantedThingJson): void
  onAside(w: WantedThingJson, words: string): void
  onWish(): void
  onNote(note: ProgramNote, done: boolean): void
  onBack(note: ProgramNote): void
}) {
  const { t } = useTranslation()
  const [all, setAll] = useKeptOpen('lost-wanted')
  const names = new Map(program.screens.map((s) => [s.id, s.name]))
  const wishes = program.notes.filter((n) => n.kind === 'wish')
  const open = wishes.filter((n) => n.doneAt === null)
  const aside = program.notes.filter((n) => n.kind === 'aside')
  const closed = [...wishes.filter((n) => n.doneAt !== null), ...aside]
  const shown = all ? program.wanted : program.wanted.slice(0, FIRST)
  const left = program.wantedInAll + open.length
  return (
    <section aria-labelledby="lost-wanted" className={PANEL} data-lost-wanted={left}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl flex-1 basis-64">
          <h2 id="lost-wanted" className={HEADING}>{t('specs.lostPrograms.wanted.title')}</h2>
          <p className="text-foreground/70">{left === 0 ? t('specs.lostPrograms.wanted.none') : t('specs.lostPrograms.wanted.text', { count: left, formatted: formatNumber(left) })}</p>
        </div>
        {program.mayEdit && <SecondaryButton className={SMALL} disabled={busy} onClick={onWish} data-lost-wish=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.note.wish')}</SecondaryButton>}
      </div>
      {left > 0 && (
        <ul className={LIST}>
          {open.map((n) => (
            <li key={n.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2" data-lost-wish-entry={n.id}>
              <span className="min-w-0 flex-1 basis-56 wrap-anywhere"><span dir="auto">{n.text}</span> <NoteBy note={n} /></span>
              {program.mayEdit && <SecondaryButton className={SMALL} disabled={busy} onClick={() => onNote(n, true)} aria-label={t('specs.lostPrograms.note.doneOf', { text: n.text })}><Check aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.note.done')}</SecondaryButton>}
            </li>
          ))}
          {shown.map((w) => {
            const words = wantedWords(w, names.get(w.screenId ?? '') ?? '')
            const said = t(words.key, words.values)
            return (
              <li key={w.key} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2" data-lost-want={w.kind}>
                <span className="min-w-0 flex-1 basis-56 wrap-anywhere">{said}</span>
                {program.mayEdit && (
                  <span className="flex min-w-0 flex-wrap gap-2">
                    <SecondaryButton className={SMALL} disabled={busy} onClick={() => onDo(w)} aria-label={t('specs.lostPrograms.wanted.doOf', { action: t(WANTED_ACTION_KEYS[w.kind]), entry: said })} data-lost-do="">{t(WANTED_ACTION_KEYS[w.kind])}</SecondaryButton>
                    {w.kind !== 'start' && <SecondaryButton className={SMALL} disabled={busy} onClick={() => onAside(w, said)} aria-label={t('specs.lostPrograms.aside.of', { entry: said })} data-lost-aside="">{t('specs.lostPrograms.aside.save')}</SecondaryButton>}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {!all && program.wanted.length > FIRST && <SecondaryButton className={`${SMALL} self-start`} onClick={() => setAll(true)} data-lost-more="">{t('specs.lostPrograms.wanted.more', { count: program.wanted.length - FIRST, formatted: formatNumber(program.wanted.length - FIRST) })}</SecondaryButton>}
      {all && program.wantedInAll > program.wanted.length && <p className="text-foreground/70">{t('specs.lostPrograms.wanted.cut', { count: program.wantedInAll - program.wanted.length, formatted: formatNumber(program.wantedInAll - program.wanted.length) })}</p>}
      {closed.length > 0 && (
        <details data-lost-closed={closed.length}>
          <summary className="w-fit cursor-pointer rounded-sm underline underline-offset-2">{t('specs.lostPrograms.wanted.closed', { count: closed.length, formatted: formatNumber(closed.length) })}</summary>
          <ul className={`mt-2 ${LIST}`}>
            {closed.map((n) => (
              <li key={n.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 flex-1 basis-56 wrap-anywhere">{t(n.kind === 'aside' ? 'specs.lostPrograms.aside.said' : 'specs.lostPrograms.note.doneSaid', { text: n.text })} <NoteBy note={n} /></span>
                {program.mayEdit && <SecondaryButton className={SMALL} disabled={busy} onClick={() => (n.kind === 'aside' ? onBack(n) : onNote(n, false))} aria-label={t('specs.lostPrograms.wanted.backOf', { text: n.text })}>{t('specs.lostPrograms.wanted.back')}</SecondaryButton>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function NoteBy({ note }: { note: Pick<ProgramNote, 'byAgent' | 'by' | 'createdAt'> }) {
  const { t } = useTranslation()
  const time = formatDateTime(note.createdAt)
  return <span className="text-foreground/70">{note.byAgent ? t('specs.lostPrograms.note.byAgent', { time }) : note.by?.name ? t('specs.lostPrograms.note.by', { name: note.by.name, time }) : time}</span>
}

// ── questions ───────────────────────────────────────────────────────────────

/** What the screens do not answer: a person who knows the program does. */
export function QuestionsPanel({ notes, mayEdit, mayWrite, busy, onAsk, onAnswer, onReopen, onDelete }: { notes: readonly ProgramNote[]; mayEdit: boolean; mayWrite: boolean; busy: boolean; onAsk(): void; onAnswer(note: ProgramNote): void; onReopen(note: ProgramNote): void; onDelete(note: ProgramNote): void }) {
  const { t } = useTranslation()
  const questions = notes.filter((n) => n.kind === 'question')
  return (
    <section aria-labelledby="lost-questions" className={PANEL} data-lost-questions={questions.length}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl flex-1 basis-64">
          <h2 id="lost-questions" className={HEADING}>{t('specs.lostPrograms.questions.title')}</h2>
          <p className="text-foreground/70">{t(questions.length === 0 ? 'specs.lostPrograms.questions.none' : 'specs.lostPrograms.questions.text')}</p>
        </div>
        {mayWrite && <SecondaryButton className={SMALL} disabled={busy} onClick={onAsk} data-lost-ask=""><MessageCircleQuestion aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.note.question')}</SecondaryButton>}
      </div>
      {questions.length > 0 && (
        <ul className={LIST}>
          {questions.map((n) => (
            <li key={n.id} className="flex min-w-0 flex-col gap-2 px-3 py-3" data-lost-question={n.doneAt ? 'answered' : 'open'}>
              <p className="wrap-anywhere"><span className="font-medium" dir="auto">{n.text}</span> <NoteBy note={n} /></p>
              {n.doneAt && <p className="whitespace-pre-wrap wrap-anywhere"><span className="font-medium">{t('specs.lostPrograms.questions.answer', { name: n.doneBy?.name ?? t('specs.lostPrograms.questions.someone') })}</span> <span dir="auto">{n.answer ?? t('specs.lostPrograms.questions.noAnswer')}</span></p>}
              {mayEdit && (
                <span className="flex min-w-0 flex-wrap gap-2">
                  {mayWrite && <SecondaryButton className={SMALL} disabled={busy} onClick={() => onAnswer(n)} aria-label={`${t(n.doneAt ? 'specs.lostPrograms.questions.change' : 'specs.lostPrograms.questions.give')}: ${n.text}`}><Pencil aria-hidden="true" className="size-4 shrink-0" />{t(n.doneAt ? 'specs.lostPrograms.questions.change' : 'specs.lostPrograms.questions.give')}</SecondaryButton>}
                  {mayWrite && n.doneAt && <SecondaryButton className={SMALL} disabled={busy} onClick={() => onReopen(n)} aria-label={t('specs.lostPrograms.questions.reopenOf', { text: n.text })}>{t('specs.lostPrograms.questions.reopen')}</SecondaryButton>}
                  <SecondaryButton className={SMALL} disabled={busy} onClick={() => onDelete(n)} aria-label={t('specs.lostPrograms.questions.deleteOf', { text: n.text })}><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.delete')}</SecondaryButton>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ── a screen ────────────────────────────────────────────────────────────────

/** A picture of the screen, or a recording that plays in place; both open whole in a tab of their own. */
function Picture({ picture, mayEdit, busy, onDelete }: { picture: AttachmentSummary; mayEdit: boolean; busy: boolean; onDelete(): void }) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  const isVideo = isAttachmentVideoType(picture.contentType)
  return (
    <li className="flex w-56 max-w-full min-w-0 flex-col gap-1" data-lost-picture={picture.id}>
      {failed ? (
        <span className="flex h-36 items-center justify-center gap-2 rounded border border-border text-foreground/70"><ImageOff aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.picture.notShown')}</span>
      ) : isVideo ? (
        <video className="h-36 w-full rounded border border-border bg-foreground/[0.06]" src={picture.url} controls preload="none" playsInline aria-label={picture.name} onError={() => setFailed(true)} />
      ) : (
        <a href={picture.url} target="_blank" rel="noreferrer" className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.lostPrograms.picture.open', { name: picture.name })}>
          <img className="h-36 w-full rounded border border-border bg-foreground/[0.03] object-contain" src={picture.url} alt="" loading="lazy" onError={() => setFailed(true)} />
        </a>
      )}
      <span className="flex min-w-0 items-center justify-between gap-1">
        <span className="min-w-0 truncate text-foreground/70" dir="auto" title={picture.name}>{picture.name}</span>
        {mayEdit && <SecondaryButton className="h-8 px-1.5" disabled={busy} onClick={onDelete} aria-label={t('specs.lostPrograms.picture.deleteOf', { name: picture.name })}><Trash2 aria-hidden="true" className={ICON} /></SecondaryButton>}
      </span>
    </li>
  )
}

function Tries({ screen, mayEdit, busy, onDelete }: { screen: Pick<ProgramScreenJson, 'name' | 'tries' | 'pictures'>; mayEdit: boolean; busy: boolean; onDelete(one: ProgramTryJson): void }) {
  const { t } = useTranslation()
  const pictures = new Map(screen.pictures.map((p) => [p.id, p]))
  return (
    <div className="max-h-96 min-w-0 overflow-auto rounded-md border border-border" tabIndex={0} role="region" aria-label={t('specs.lostPrograms.try.region', { screen: screen.name })}>
      <table className="w-full border-collapse text-left">
        <thead className="sticky top-0 bg-background">
          <tr className="border-b border-border">
            {(['field', 'value', 'result', 'answer'] as const).map((c) => <th key={c} scope="col" className="px-3 py-2 align-bottom font-medium">{t(`specs.lostPrograms.try.column.${c}`)}</th>)}
            {mayEdit && <th scope="col" className="px-3 py-2"><span className="sr-only">{t('specs.lostPrograms.delete')}</span></th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {screen.tries.map((one) => {
            const picture = one.pictureId ? pictures.get(one.pictureId) : undefined
            return (
              <tr key={one.id} data-lost-try={one.taken ? 'taken' : 'refused'}>
                <td className="max-w-56 px-3 py-2 align-top wrap-anywhere"><bdi>{one.field}</bdi></td>
                <td className="max-w-72 min-w-24 px-3 py-2 align-top font-mono wrap-anywhere">{one.value === '' ? <span className="font-sans text-foreground/70">{t('specs.lostPrograms.try.leftEmpty')}</span> : <bdi>{one.value}</bdi>}</td>
                <td className="px-3 py-2 align-top"><span className="inline-flex items-center gap-1">{one.taken ? <Check aria-hidden="true" className={ICON} /> : <X aria-hidden="true" className={ICON} />}{t(one.taken ? 'specs.lostPrograms.try.wasTaken' : 'specs.lostPrograms.try.wasRefused')}</span></td>
                <td className="max-w-96 min-w-32 px-3 py-2 align-top wrap-anywhere">
                  {one.answer && <span dir="auto">{one.answer}</span>} {one.missing && <MarkBadge mark="missing" />} {one.waits && !one.missing && <Badge icon={Hourglass} look={QUIET} name="waits">{t('specs.lostPrograms.mark.waits')}</Badge>}{' '}
                  {picture && <a href={picture.url} target="_blank" rel="noreferrer" className="rounded-sm underline underline-offset-2">{t('specs.lostPrograms.try.showPicture')}</a>}
                </td>
                {mayEdit && <td className="px-3 py-2 text-right align-top"><SecondaryButton className="h-8 px-1.5" disabled={busy} onClick={() => onDelete(one)} aria-label={t('specs.lostPrograms.try.deleteOf', { value: one.value || t('specs.lostPrograms.try.leftEmpty'), field: one.field })}><Trash2 aria-hidden="true" className={ICON} /></SecondaryButton></td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-1.5"><h4 className="font-medium">{title}</h4>{children}</div>
}

export interface ScreenActions {
  onAccept(screen: ProgramScreenJson): void
  onChange(screen: ProgramScreenJson): void
  onPicture(screen: ProgramScreenJson): void
  onTry(screen: ProgramScreenJson): void
  onDelete(screen: ProgramScreenJson): void
  onDeleteTry(screen: ProgramScreenJson, one: ProgramTryJson): void
  onDeletePicture(screen: ProgramScreenJson, picture: AttachmentSummary): void
}

/** What is known of a screen, with a word on everything that nobody accepted yet or that no page said. */
export function ScreenCard({ screen, mayEdit, mayWrite, mayTry, busy, open, onOpen, actions }: { screen: ProgramScreenJson; /** They may delete it, also while the feature is off. */ mayEdit: boolean; mayWrite: boolean; mayTry: boolean; busy: boolean; open: boolean; onOpen(open: boolean): void; actions: ScreenActions }) {
  const { t } = useTranslation()
  const marks = marksOf(screen)
  const waiting = screen.waits || screen.tries.some((one) => one.waits)
  const counts = formatList([
    t('specs.lostPrograms.count.fields', { count: screen.fields.length, formatted: formatNumber(screen.fields.length) }),
    t('specs.lostPrograms.count.buttons', { count: screen.buttons.length, formatted: formatNumber(screen.buttons.length) }),
    t('specs.lostPrograms.count.messages', { count: screen.messages.length, formatted: formatNumber(screen.messages.length) }),
    t('specs.lostPrograms.tries', { count: screen.tries.length, formatted: formatNumber(screen.tries.length) }),
  ])
  const isEmpty = screen.fields.length + screen.buttons.length + screen.messages.length === 0
  return (
    <li className={`${SPECS_PANEL} min-w-0 text-label-sm`} id={`screen-${screen.id}`} data-lost-screen={screen.name} data-lost-state={screen.checking ? 'checking' : waiting ? 'waits' : 'accepted'}>
      <details className="group" open={open} onToggle={(event) => event.currentTarget.open !== open && onOpen(event.currentTarget.open)}>
        <summary className="flex min-w-0 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 rounded-xl px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:px-5">
          <h3 className="min-w-0 text-label font-semibold wrap-anywhere"><span className="font-normal text-foreground/70 tabular-nums">{formatNumber(screen.number)}</span> <span dir="auto">{screen.name}</span></h3>
          {screen.checking ? <Badge icon={Hourglass} look={QUIET} name="checking">{t('specs.lostPrograms.mark.checking')}</Badge> : waiting ? <Badge icon={CircleDashed} look={NOTE} name="waits">{t('specs.lostPrograms.mark.waits')}</Badge> : <Badge icon={Check} look="bg-accent-tint text-accent" name="accepted">{t('specs.lostPrograms.mark.accepted')}</Badge>}
          <ChevronDown aria-hidden="true" className="ms-auto size-4 shrink-0 text-foreground/70 group-open:rotate-180" />
          <span className="basis-full text-foreground/70">{counts}</span>
        </summary>
        <div className="flex min-w-0 flex-col gap-4 px-4 pb-4 sm:px-5 sm:pb-5">
          {screen.place && <p className="wrap-anywhere"><span className="text-foreground/70">{t('specs.lostPrograms.screen.placeSaid')}</span> <bdi>{screen.place}</bdi></p>}
          {screen.missing.length > 0 && <p className={`rounded-md px-3 py-2 ${NOTE}`} data-lost-missing={screen.missing.length}>{t('specs.lostPrograms.screen.missing', { count: screen.missing.length, formatted: formatNumber(screen.missing.length) })}</p>}
          {isEmpty && <p className="text-foreground/70">{t(screen.pictures.length > 0 ? 'specs.lostPrograms.screen.onlyPicture' : 'specs.lostPrograms.screen.empty')}</p>}
          {screen.fields.length > 0 && (
            <Part title={t('specs.lostPrograms.screen.fields')}>
              <ul className={LIST}>
                {screen.fields.map((f) => (
                  <li key={f.name} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2" data-lost-field={f.name}>
                    <span className="min-w-0 font-medium wrap-anywhere" dir="auto">{f.name}</span> <MarkBadge mark={marks.of(f.name)} />
                    <span className="min-w-0 text-foreground/80 wrap-anywhere">
                      {t(FIELD_KIND_KEYS[f.kind])}
                      {f.options.length > 0 && <>: {f.options.map((o, n) => <span key={o}>{n > 0 && ', '}<bdi>{o}</bdi>{marks.of(o) !== null && <> <MarkBadge mark={marks.of(o)} /></>}</span>)}</>}
                      {f.maxLength !== null && <>, {t('specs.lostPrograms.screen.length', { count: f.maxLength, formatted: formatNumber(f.maxLength) })} <MarkBadge mark={marks.limit(f.name, f.maxLength)} /></>}
                    </span>
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {screen.buttons.length > 0 && (
            <Part title={t('specs.lostPrograms.screen.buttons')}>
              <ul className={LIST}>
                {screen.buttons.map((b) => (
                  <li key={b.name} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2" data-lost-button={b.name}>
                    <span className="min-w-0 font-medium wrap-anywhere" dir="auto">{b.name}</span> <MarkBadge mark={marks.of(b.name)} />
                    {b.leadsTo !== null && <span className="min-w-0 text-foreground/80 wrap-anywhere">{t('specs.lostPrograms.screen.leadsTo', { name: b.leadsTo })} <MarkBadge mark={marks.leads(b.name, b.leadsTo)} /></span>}
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {screen.messages.length > 0 && (
            <Part title={t('specs.lostPrograms.screen.messages')}>
              <ul className={LIST}>
                {screen.messages.map((m) => (
                  <li key={m.text} className="flex min-w-0 flex-col gap-0.5 px-3 py-2" data-lost-message={m.text}>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><q className="min-w-0 font-medium wrap-anywhere" dir="auto">{m.text}</q> <MarkBadge mark={marks.of(m.text)} /></span>
                    {m.when !== null && <span className="text-foreground/80 wrap-anywhere">{t('specs.lostPrograms.screen.when', { when: m.when })}</span>}
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {screen.tries.length > 0 && <Part title={t('specs.lostPrograms.try.title')}><Tries screen={screen} mayEdit={mayEdit} busy={busy} onDelete={(one) => actions.onDeleteTry(screen, one)} /></Part>}
          {screen.pictures.length > 0 && (
            <Part title={t('specs.lostPrograms.picture.heading')}>
              <ul className="flex min-w-0 flex-wrap gap-3">
                {/* only an open card loads its pictures */}
                {open && screen.pictures.map((p) => <Picture key={p.id} picture={p} mayEdit={mayEdit} busy={busy} onDelete={() => actions.onDeletePicture(screen, p)} />)}
              </ul>
            </Part>
          )}
          <p className="text-foreground/70">
            {t(screen.byAgent ? 'specs.lostPrograms.screen.byAgent' : screen.by?.name ? 'specs.lostPrograms.screen.by' : 'specs.lostPrograms.screen.at', { name: screen.by?.name ?? '', time: formatDateTime(screen.createdAt) })}
            {screen.acceptedAt && ` ${t(screen.acceptedBy?.name ? 'specs.lostPrograms.screen.acceptedBy' : 'specs.lostPrograms.screen.acceptedAt', { name: screen.acceptedBy?.name ?? '', time: formatDateTime(screen.acceptedAt) })}`}
          </p>
          {mayEdit && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {mayWrite && waiting && !isEmpty && !screen.checking && <PrimaryButton className="gap-2" disabled={busy} aria-disabled={busy} onClick={() => actions.onAccept(screen)} aria-label={t('specs.lostPrograms.wanted.doOf', { action: t('specs.lostPrograms.screen.accept'), entry: screen.name })} data-lost-accept=""><Check aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.screen.accept')}</PrimaryButton>}
              {mayWrite && <SecondaryButton className={SMALL} disabled={busy} onClick={() => actions.onChange(screen)} aria-label={t('specs.lostPrograms.wanted.doOf', { action: t('specs.lostPrograms.screen.change'), entry: screen.name })} data-lost-change=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.screen.change')}</SecondaryButton>}
              {mayWrite && <SecondaryButton className={SMALL} disabled={busy} onClick={() => actions.onPicture(screen)} aria-label={t('specs.lostPrograms.wanted.doOf', { action: t('specs.lostPrograms.picture.add'), entry: screen.name })} data-lost-add-picture=""><Eye aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.picture.add')}</SecondaryButton>}
              {mayTry && screen.fields.length > 0 && <SecondaryButton className={SMALL} disabled={busy} onClick={() => actions.onTry(screen)} aria-label={t('specs.lostPrograms.wanted.doOf', { action: t('specs.lostPrograms.try.add'), entry: screen.name })} data-lost-add-try=""><Play aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.try.add')}</SecondaryButton>}
              <SecondaryButton className={SMALL} disabled={busy} onClick={() => actions.onDelete(screen)} aria-label={t('specs.lostPrograms.screen.deleteOf', { name: screen.name })} data-lost-delete-screen=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.delete')}</SecondaryButton>
            </div>
          )}
        </div>
      </details>
    </li>
  )
}

export function OffNotice() {
  const { t } = useTranslation()
  return <div data-lost-off=""><Notice tone="info">{t('specs.lostPrograms.off')}</Notice></div>
}
