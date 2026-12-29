/**
 * REG-2: files whose texts say nearly the same, and which of them counts.
 *
 * - `useCopies` reads the groups of a place, again after each change of its files and every few seconds while files wait to
 *   be compared. While the feature is turned off there are none, and the page says nothing of it.
 * - `SimilarFilesLine` stands above the list of files; its button opens `SimilarFilesDialog`: each group with the files'
 *   names, dates, sizes and how far they agree. **Compare** shows where two texts differ, in the view of a document's
 *   versions. **This one counts** puts the others behind it; **Undo** takes that back.
 * - `CopyQuestionLine` asks on a file's own row whether it replaces the one that counts, when it came later;
 *   `ReplacedLine` says there what a file was replaced by.
 *
 * TRC-2: `CompareVersionsDialog` shows an earlier version of one file beside the one of now, in the same view.
 *
 * After each decision the dialog says what changed and takes the focus there, since the button that was pressed may be gone.
 */
import { useCallback, useEffect, useId, useRef, useState, type ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy } from 'lucide-react'
import { KNOWLEDGE_COMPARE_MAX_CHARS, type KnowledgeComparison, type KnowledgeCopies, type KnowledgeCopiesBody, type KnowledgeCopy, type KnowledgeCopyGroup, type KnowledgeFile, type PlatformClient } from '@nexgile/platform-client'
import { formatPercent } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog, type SettingsDialogProps } from '../../settings/components/SettingsDialog'
import { formatShortDateTime } from '../../settings/format'
import { useFlag } from '../../shell/flags'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { openingMode } from '../versions/compare-model'
import { CompareBody } from '../versions/CompareView'
import { chosenOf, COPIES_POLL_MS, mayKeepAll, mayKeepBoth, mayUndo, olderFirst, othersOf, replacedIf, type CopyQuestion } from './copies-model'
import { sizeWords } from './model'

type Client = Pick<PlatformClient, 'call'>
type Decide = (file: Pick<KnowledgeCopy, 'id'>, body: KnowledgeCopiesBody) => Promise<void>

export interface Copies {
  /** Null until they were read, and while the feature is off. */
  data: KnowledgeCopies | null
  reload(): Promise<void>
  /** Sends a decision and reads the groups again; it throws what the server answers. */
  decide: Decide
}

export function useCopies(client: Client, orgId: string, projectId: string | null, isWanted = true): Copies {
  const on = useFlag('specs.knowledge_copies', orgId) && isWanted
  const [data, setData] = useState<KnowledgeCopies | null>(null)
  /** A read that began before a change must not bring back what was there before it. */
  const reads = useRef(0)

  const reload = useCallback(async () => {
    if (!on) return
    const read = ++reads.current
    // the page works without the groups: a read that fails is made again by the next change
    const answer = await (projectId === null
      ? client.call('specs.knowledge.org.copies.list', { params: { orgId } })
      : client.call('specs.knowledge.project.copies.list', { params: { orgId, projectId } })
    ).catch(() => null)
    if (read === reads.current) setData(answer)
  }, [client, on, orgId, projectId])

  useEffect(() => {
    const counter = reads
    void reload()
    return () => {
      counter.current++
    }
  }, [reload])

  const waiting = (data?.waiting ?? 0) > 0
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void reload(), COPIES_POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, reload])

  const decide = useCallback<Decide>(
    async (file, body) => {
      await client.call('specs.knowledge.copies.decide', { params: { orgId, fileId: file.id }, body })
      await reload()
    },
    [client, orgId, reload],
  )
  return { data: on ? data : null, reload, decide }
}

export function SimilarFilesLine({ copies, onOpen }: { copies: KnowledgeCopies | null; onOpen(): void }) {
  const { t } = useTranslation()
  if (!copies || copies.total === 0) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2" data-knowledge-copies={copies.total}>
      <p className="flex min-w-0 items-center gap-2 text-label-sm">
        <Copy aria-hidden="true" className="size-4 shrink-0 text-foreground/70" />
        {copies.open > 0 ? t('specs.knowledge.copies.open', { count: copies.open }) : t('specs.knowledge.copies.decided', { count: copies.total })}
      </p>
      <SecondaryButton onClick={onOpen} aria-haspopup="dialog" data-knowledge-copies-open="">{t('specs.knowledge.copies.show')}</SecondaryButton>
    </div>
  )
}

/** On the row of a file: another one counts instead of it. */
export function ReplacedLine({ file, canManage, busy, onCountAgain }: { file: Pick<KnowledgeFile, 'name' | 'replacedBy'>; canManage: boolean; busy: boolean; onCountAgain?(): void }) {
  const { t } = useTranslation()
  if (!file.replacedBy) return null
  return (
    <p className="flex flex-wrap items-center gap-2 text-label-sm" data-knowledge-replaced="">
      <span className="min-w-0 break-words rounded-full border border-border px-2 py-0.5">{t('specs.knowledge.copies.replacedBy', { name: file.replacedBy.name })}</span>
      {canManage && onCountAgain && (
        <button type="button" onClick={onCountAgain} disabled={busy} className="underline underline-offset-2" aria-label={t('specs.knowledge.copies.countAgainOf', { name: file.name })} data-knowledge-count-again="">
          {t('specs.knowledge.copies.countAgain')}
        </button>
      )}
    </p>
  )
}

/** On the row of a file that came after a person had chosen the one that counts: does it replace that? */
export function CopyQuestionLine({ question, busy, onAnswer, onCompare }: { question: CopyQuestion; busy: boolean; onAnswer(replaces: boolean): void; onCompare(): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-2 rounded-md bg-accent/10 px-3 py-2" data-knowledge-copy-question="">
      <p id={id} className="min-w-0 flex-1 basis-60 break-words text-label-sm">{t('specs.knowledge.copies.question', { name: question.chosen.name })}</p>
      <SecondaryButton onClick={onCompare} disabled={busy} aria-haspopup="dialog" data-knowledge-copy-compare="">{t('specs.knowledge.copies.compare')}</SecondaryButton>
      <SecondaryButton onClick={() => onAnswer(false)} disabled={busy} data-knowledge-copy-no="">{t('specs.knowledge.copies.answerNo')}</SecondaryButton>
      <PrimaryButton onClick={() => onAnswer(true)} disabled={busy} data-knowledge-copy-yes="">{t('specs.knowledge.copies.answerYes')}</PrimaryButton>
    </div>
  )
}

export interface CopyGroupProps {
  group: KnowledgeCopyGroup
  /** On a project's page the organisation's files say that they are. */
  projectId: string | null
  locale: string
  busy: boolean
  onDecide(file: KnowledgeCopy, body: KnowledgeCopiesBody): void
  onCompare(from: KnowledgeCopy, to: KnowledgeCopy): void
}

/** One group of near-copies and what a person may say of them. */
export function CopyGroup({ group, projectId, locale, busy, onDecide, onCompare }: CopyGroupProps) {
  const { t } = useTranslation()
  const id = useId()
  const first = group.files[0]!
  const chosen = chosenOf(group)
  const counting = group.files.filter((f) => !f.replacedBy).length
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" aria-labelledby={`${id}-title`} data-knowledge-copy-group={first.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="min-w-0 break-words text-label font-medium">{t('specs.knowledge.copies.group', { count: group.total - 1, name: first.name })}</h3>
        <div className="flex flex-wrap gap-2">
          {mayKeepAll(group) && (
            <SecondaryButton onClick={() => onDecide(first, { decision: 'all', others: othersOf(group, first) })} disabled={busy} aria-describedby={`${id}-title`} data-knowledge-copies-all="">{t('specs.knowledge.copies.keepAll')}</SecondaryButton>
          )}
          {chosen && mayUndo(group) && (
            <SecondaryButton onClick={() => onDecide(chosen, { decision: 'undo' })} disabled={busy} aria-label={t('specs.knowledge.copies.undoOf', { name: chosen.name })} data-knowledge-copies-undo="">{t('specs.knowledge.copies.undo')}</SecondaryButton>
          )}
        </div>
      </div>
      {group.total > group.files.length && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.copies.shown', { shown: group.files.length, count: group.total })}</p>}
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {group.files.map((file) => {
          const replaced = replacedIf(group, file)
          return (
            <li key={file.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-2" data-knowledge-copy={file.id}>
              <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                <p className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="min-w-0 break-all text-label-sm font-medium">{file.name}</span>
                  {(chosen?.id === file.id || (chosen === null && counting === 1 && !file.replacedBy)) && <span className="rounded-full border border-accent px-2 py-0.5 text-label-sm" data-knowledge-copy-counts="">{t('specs.knowledge.copies.counts')}</span>}
                  {file.replacedBy && <span className="min-w-0 break-words rounded-full border border-border px-2 py-0.5 text-label-sm" data-knowledge-copy-replaced="">{t('specs.knowledge.copies.replacedBy', { name: file.replacedBy.name })}</span>}
                </p>
                <p className="text-label-sm text-foreground/70">
                  {[
                    formatShortDateTime(file.changedAt, locale) ?? '',
                    sizeWords(file.sizeBytes, locale),
                    ...(projectId !== null && file.projectId === null ? [t('specs.knowledge.copies.ofOrganisation')] : []),
                    ...(file.agreement !== null ? [t('specs.knowledge.copies.agreement', { percent: formatPercent(file.agreement, { locale }), name: first.name })] : []),
                  ].join(' · ')}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {file.id !== first.id && (
                  <SecondaryButton onClick={() => onCompare(...olderFirst(file, first))} disabled={busy} aria-haspopup="dialog" aria-label={t('specs.knowledge.copies.compareOf', { name: file.name, other: first.name })} data-knowledge-copy-compare="">{t('specs.knowledge.copies.compare')}</SecondaryButton>
                )}
                {mayKeepBoth(group, file) && (
                  <SecondaryButton onClick={() => onDecide(file, { decision: 'this_too', others: othersOf(group, file) })} disabled={busy} aria-label={t('specs.knowledge.copies.keepBothOf', { name: file.name })} data-knowledge-copy-too="">{t('specs.knowledge.copies.keepBoth')}</SecondaryButton>
                )}
                {replaced.length > 0 && (
                  <PrimaryButton onClick={() => onDecide(file, { decision: 'only_this', others: replaced })} disabled={busy} aria-label={t('specs.knowledge.copies.chooseOf', { name: file.name })} data-knowledge-copy-choose="">{t('specs.knowledge.copies.choose')}</PrimaryButton>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </li>
  )
}

interface ComparisonViewProps {
  /** Reads the two texts; the same function as long as they are the same two. */
  read(): Promise<KnowledgeComparison>
  /** What the two sides are called: the files' names when absent. */
  names?: { from: string; to: string }
  backLabel: string
  problemOf(error: unknown): SpecsProblem
  onBack(): void
}

/** Where two texts differ, in the view of a document's versions. */
export function ComparisonView({ read, names, backLabel, problemOf, onBack }: ComparisonViewProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; both: KnowledgeComparison } | { status: 'error'; problem: SpecsProblem }>({ status: 'loading' })
  useEffect(() => {
    let live = true
    read().then(
      (both) => live && setState({ status: 'ready', both }),
      (error) => live && setState({ status: 'error', problem: problemOf(error) }),
    )
    return () => {
      live = false
    }
  }, [read, problemOf])
  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.versions.compare.loading')} />
  if (state.status === 'error')
    return (
      <div className="flex flex-col items-start gap-2">
        <SpecsProblemNotice problem={state.problem} />
        <SecondaryButton onClick={onBack}>{backLabel}</SecondaryButton>
      </div>
    )
  const { both } = state
  return (
    <div className="flex min-w-0 flex-col gap-2" data-knowledge-comparison="">
      {(both.from.cut || both.to.cut) && <p role="note" className="text-label-sm text-foreground/70">{t('specs.knowledge.copies.cut', { max: KNOWLEDGE_COMPARE_MAX_CHARS })}</p>}
      <CompareBody compare={{ hunks: both.hunks, stats: both.stats }} names={names ?? { from: both.from.name, to: both.to.name }} files={!names} initialMode={openingMode(both.hunks)} onBack={onBack} backLabel={backLabel} />
    </div>
  )
}

/** Where the texts of two files differ. */
export function CompareFiles({ client, orgId, from, to, ...view }: { client: Client; orgId: string; from: Pick<KnowledgeCopy, 'id'>; to: Pick<KnowledgeCopy, 'id'> } & Omit<ComparisonViewProps, 'read' | 'names'>) {
  const read = useCallback(() => client.call('specs.knowledge.copies.compare', { params: { orgId, fileId: from.id, otherId: to.id } }), [client, orgId, from.id, to.id])
  return <ComparisonView read={read} {...view} />
}

export interface CompareVersionsDialogProps {
  client: Client
  orgId: string
  file: Pick<KnowledgeFile, 'id' | 'name' | 'currentVersion'>
  /** The earlier version. */
  version: number
  problemOf(error: unknown): SpecsProblem
  onClose(): void
  /** The dialog itself; tests that render without a page give their own. */
  Frame?: ComponentType<SettingsDialogProps>
}

/** TRC-2: an earlier version of a file beside the one that is searched now. */
export function CompareVersionsDialog({ client, orgId, file, version, problemOf, onClose, Frame = SettingsDialog }: CompareVersionsDialogProps) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.knowledge.versions.compare', { params: { orgId, fileId: file.id, version }, query: {} }), [client, orgId, file.id, version])
  const nameOf = (n: number) => t('specs.knowledge.versions.version', { version: n })
  return (
    <Frame
      name="knowledge-versions"
      title={t('specs.knowledge.versions.compareTitle', { name: file.name })}
      description={<p>{t('specs.knowledge.versions.compareIntro', { from: version, to: file.currentVersion })}</p>}
      wide="xl"
      scrollBody
      busy={false}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} data-knowledge-versions-close="">{t('specs.knowledge.copies.close')}</SecondaryButton>}
    >
      <ComparisonView read={read} names={{ from: nameOf(version), to: nameOf(file.currentVersion) }} problemOf={problemOf} backLabel={t('specs.knowledge.copies.close')} onBack={onClose} />
    </Frame>
  )
}

export interface SimilarFilesDialogProps {
  client: Client
  orgId: string
  projectId: string | null
  copies: KnowledgeCopies
  locale: string
  decide: Decide
  problemOf(error: unknown): SpecsProblem
  onClose(): void
  /** Opens with these two beside each other (a question on a file's row). */
  comparing?: { from: KnowledgeCopy; to: KnowledgeCopy } | null
  /** The dialog itself; tests that render without a page give their own. */
  Frame?: ComponentType<SettingsDialogProps>
}

/** What the last decision did, with what takes it back when the group is not there any more to say so. */
interface Done {
  words: string
  undo: { file: KnowledgeCopy; body: KnowledgeCopiesBody } | null
}

const DONE_KEYS: Record<KnowledgeCopiesBody['decision'], string> = {
  only_this: 'specs.knowledge.copies.done.chosen',
  undo: 'specs.knowledge.copies.done.undone',
  counts: 'specs.knowledge.copies.done.counts',
  this_too: 'specs.knowledge.copies.done.both',
  all: 'specs.knowledge.copies.done.all',
  ask_again: 'specs.knowledge.copies.done.undone',
}

export function SimilarFilesDialog({ client, orgId, projectId, copies, locale, decide, problemOf, onClose, comparing: asked = null, Frame = SettingsDialog }: SimilarFilesDialogProps) {
  const { t } = useTranslation()
  const [comparing, setComparing] = useState(asked)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Done | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const result = useRef<HTMLDivElement>(null)
  // once the words are there: an empty line takes no focus
  useEffect(() => {
    if (done || problem) result.current?.focus()
  }, [done, problem])

  async function send(file: KnowledgeCopy, body: KnowledgeCopiesBody) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await decide(file, body)
      setDone({ words: t(DONE_KEYS[body.decision], { name: file.name }), undo: body.decision === 'all' || body.decision === 'this_too' ? { file, body: { decision: 'ask_again', others: body.others } } : null })
    } catch (error) {
      setDone(null)
      setProblem(problemOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Frame
      name="knowledge-copies"
      title={t('specs.knowledge.copies.title')}
      description={comparing ? undefined : <p>{t('specs.knowledge.copies.intro')}</p>}
      wide="xl"
      scrollBody
      busy={busy}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} data-knowledge-copies-close="">{t('specs.knowledge.copies.close')}</SecondaryButton>}
    >
      {comparing ? (
        <CompareFiles client={client} orgId={orgId} from={comparing.from} to={comparing.to} problemOf={problemOf} backLabel={t(asked ? 'specs.knowledge.copies.close' : 'specs.knowledge.copies.back')} onBack={asked ? onClose : () => setComparing(null)} />
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          <div ref={result} tabIndex={-1} role="status" className="outline-none empty:hidden" data-knowledge-copies-done="">
            {problem ? (
              <SpecsProblemNotice problem={problem} />
            ) : done ? (
              <p className="flex flex-wrap items-center gap-2 rounded-md bg-accent/10 px-3 py-2 text-label-sm">
                <span className="min-w-0 break-words">{done.words}</span>
                {done.undo && (
                  <button type="button" onClick={() => void send(done.undo!.file, done.undo!.body)} disabled={busy} className="underline underline-offset-2" data-knowledge-copies-again="">{t('specs.knowledge.copies.undo')}</button>
                )}
              </p>
            ) : null}
          </div>
          {copies.waiting > 0 && <p className="text-label-sm text-foreground/70" data-knowledge-copies-waiting="">{t('specs.knowledge.copies.waiting', { count: copies.waiting })}</p>}
          {copies.total === 0 && <p className="text-label-sm">{t('specs.knowledge.copies.none')}</p>}
          {copies.total > copies.groups.length && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.copies.groupsShown', { shown: copies.groups.length, count: copies.total })}</p>}
          <ul className="flex min-w-0 flex-col gap-3" aria-label={t('specs.knowledge.copies.title')}>
            {copies.groups.map((group) => (
              <CopyGroup key={group.files[0]!.id} group={group} projectId={projectId} locale={locale} busy={busy} onDecide={(file, body) => void send(file, body)} onCompare={(from, to) => setComparing({ from, to })} />
            ))}
          </ul>
        </div>
      )}
    </Frame>
  )
}
