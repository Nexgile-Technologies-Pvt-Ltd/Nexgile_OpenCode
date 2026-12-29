/**
 * The sources to check of a project, `/o/:orgSlug/specs/:projectKey/sources-to-check` (TRC-2): the places of its
 * documents whose file, lines of code, frame in Figma (DSI-5) or row of a configuration table (DBR-2) changed since somebody last looked, approved documents
 * first. Each entry has the words, or the pictures, as they were and as they are, side by side; one whose file the reader
 * may not open says so, and who can. One whose file was withdrawn (TRC-3) asks whether the place still holds, above the
 * words it quotes.
 *
 * What a person may do comes with each entry (the server decides again when they do it):
 *
 * - **Still right**, with a note if they like: the words of today become the source, those of a withdrawn file stay it;
 * - **Choose another source** for the place of one that was withdrawn, or that ends (TRC-4);
 * - **Ask the agent for a change** opens the agent drawer on a new chat with the request filled in; nothing is sent;
 * - **Reopen and change** for an approved phase: the reopen dialog of the spec page, then the document at the place;
 * - **Remove the source** where nothing stands in its place any more, or its file was withdrawn.
 *
 * A requirement of another project that has a newer version, or was withdrawn, has answers of its own (SGN-6,
 * `shared-requirements/SharedLines.tsx`).
 *
 * **Ask the owner** (TRC-5) sends a question about a file's passage to who keeps the file; what waits for an answer is one
 * link away.
 *
 * When somebody else was first, the page says who. The list is read again when a source of the project changes.
 * `?document=<id>` lists one document's sources (the workflow bar's link).
 */
import { SPECS_LINK } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { REQUIREMENT_SOURCE_LIMITS, type SourceCheckAction, type SourcesToCheck, type SourceToCheck, type SpecProjectDetail } from '@nexgile/platform-client'
import { FileCheck2, MessageCircleQuestion } from 'lucide-react'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellPath, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { documentLabel, referenceKey } from '../agent/chat/references'
import { ReopenDialog, alsoReopened, contractsReopened } from '../approvals/ReopenDialog'
import { approvalProblem, stepsOf, type StepView } from '../approvals/model'
import { nameWords } from '../approvals/name-words'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { configTablesPath, differencePath, differencesPath, isDocumentId, sourceQuestionsPath, sourcesToCheckPath } from '../paths'
import { SHARED_REQUIREMENTS_FLAG } from '../shared-requirements/flag'
import { DifferentAnswer, SharedLines, type SharedAnswering, type SharedLinesProps, type SharedOutcome } from '../shared-requirements/SharedLines'
import { AskOwnerDialog } from '../source-questions/AskOwnerDialog'
import { CodeLines, ContraryNumber } from '../sources/CodeLines'
import { ConfigCellView } from '../sources/ConfigCellView'
import { DIFFERENCES_FLAG, differenceFromSource, mayBeWrong } from '../sources/difference-from-source'
import { FrameView, useFrameWaits } from '../sources/FrameView'
import { MeasurementLines } from '../sources/MeasurementLines'
import { kindsToAdd } from '../sources/add-source'
import { useTicketsCopied } from '../sources/useTicketsCopied'
import { AddSourceDialog } from '../sources/AddSourceDialog'
import { ValidityBadge } from '../knowledge/FileValidity'
import { KNOWLEDGE_OWNERS_FLAG } from '../knowledge/owner-model'
import { badgeWords } from '../knowledge/validity-model'
import { askedOf, changedAtOf, contraryOf, HIDDEN_KEYS, placeOfSource, SOURCE_KIND_KEYS, sourceProblem, type Asked } from '../sources/model'
import { PassageChange } from '../sources/PassageChange'
import { passageHref } from '../sources/SourceList'
import { SourceEnds } from '../sources/SourceValidity'
import { SourceWithdrawn } from '../sources/SourceWithdrawn'
import type { SpecsProblem } from '../specs-errors'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { actionsOf, askedOfWords, changesList, CONFIRM_KEYS, confirmedWords, countWords, documentSuggestionHref, documentThreadHref, placeOfItem, REQUEST_KEYS, without, type Words } from './model'

const L = REQUIREMENT_SOURCE_LIMITS

export interface Place {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
}

export type CheckList = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; list: SourcesToCheck; loadingMore: boolean; moreError: unknown }

const ACTION_KEYS: Record<SourceCheckAction, string> = {
  confirm: 'specs.sources.code.stillRight',
  replace: 'specs.sources.replace.action',
  suggest: 'specs.sourcesToCheck.actions.ask',
  reopen: 'specs.sourcesToCheck.actions.reopen',
  remove: 'specs.sourcesToCheck.actions.remove',
}

export interface SourceRowProps {
  item: SourceToCheck
  at: Place
  /** The agent may be asked for a change (the organisation's switches). */
  agent: boolean
  /** An action is on its way. */
  busy: boolean
  onAction(action: SourceCheckAction, item: SourceToCheck, from: HTMLElement): void
  /** QAL-2: lines of code do not do what the place says; absent while differences are switched off. */
  onNoLonger?: ((item: SourceToCheck) => void) | undefined
  /** TRC-5: asks who keeps the file; absent for who may not comment, and while that is switched off. */
  onAsk?: ((item: SourceToCheck) => void) | undefined
  /** SGN-6: how a requirement of another project is answered; absent while that is switched off. */
  sharedAnswering?: ((item: SourceToCheck) => SharedAnswering) | undefined
}

export function SourceRow({ item, at, agent, busy, onAction, onNoLonger, onAsk, sharedAnswering }: SourceRowProps) {
  const { t } = useTranslation()
  const { source, document } = item
  const where = placeOfItem(item, at, t)
  const title = `${where.document}, ${where.place}`
  const changedAt = source.change?.changedAt ?? source.code?.changedAt ?? source.frame?.changedAt ?? source.configRow?.changedAt ?? source.measurement?.changedAt ?? source.shared?.changedAt
  const { withdrawn, validity } = source
  const pathname = useShellPath()
  const passage = passageHref(source, pathname)
  const { shared } = source
  const actions = shared ? [] : actionsOf(item, agent)
  const noLonger = onNoLonger !== undefined && item.allowed.includes('confirm') && mayBeWrong(source) && (
    <SecondaryButton key="no-longer" disabled={busy} aria-disabled={busy} aria-label={t('specs.sourcesToCheck.actions.of', { action: t('specs.sources.code.noLonger'), place: title })} onClick={() => onNoLonger(item)} data-check-action="wrong">
      {t('specs.sources.code.noLonger')}
    </SecondaryButton>
  )
  const contrary = contraryOf(source) !== null
  const asks = onAsk !== undefined && source.readable && source.kind === 'knowledge' && source.fileState === 'here'
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-4 text-label-sm sm:px-5" data-check-source={source.id} data-check-approved={document.approved} data-check-readable={source.readable}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        {where.href ? (
          <ShellLink href={where.href} className="min-w-0 text-label font-semibold wrap-anywhere underline-offset-2 hover:underline" data-check-place="">
            <span dir="auto">{title}</span>
          </ShellLink>
        ) : (
          <span className="min-w-0 text-label font-semibold wrap-anywhere" dir="auto" data-check-place="">{title}</span>
        )}
        <span className={`shrink-0 rounded px-1.5 py-0.5 ${document.approved ? 'bg-accent-tint text-accent' : 'border border-border'}`} data-check-state={document.approved ? 'approved' : 'draft'}>
          {t(document.approved ? 'specs.sourcesToCheck.state.approved' : 'specs.sourcesToCheck.state.draft')}
        </span>
      </div>
      <p className="min-w-0 wrap-anywhere" dir="auto" data-check-words="">{source.anchorText}</p>
      {source.readable ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="min-w-0 text-foreground/70 wrap-anywhere">
            {t(SOURCE_KIND_KEYS[source.kind])}:{' '}
            {passage ? (
              <ShellLink href={passage} dir="auto" className="font-medium underline underline-offset-2" data-check-passage="">{source.name}</ShellLink>
            ) : (
              <span dir="auto" className={source.code ? 'font-mono' : 'font-medium'}>{source.name}</span>
            )}
          </p>
          {withdrawn && <SourceWithdrawn withdrawn={withdrawn} />}
          {validity && (
            <>
              {badgeWords(validity) && <p><ValidityBadge mark={validity} /></p>}
              <SourceEnds validity={validity} />
            </>
          )}
          {source.change ? <PassageChange change={source.change} version={source.fileVersion} /> : source.code ? <CodeLines code={source.code} words={source.anchorText} difference={source.difference} differenceHref={(number) => differencePath(at.orgSlug, at.projectKey, number)} onStillRight={null} busy={false} /> : null}
          {(withdrawn || validity?.asks) && source.quote && !source.change?.was && (
            <blockquote className="max-h-60 min-w-0 overflow-auto rounded-sm border-l-2 border-border bg-foreground/5 px-2 py-1 whitespace-pre-wrap wrap-anywhere" dir="auto" data-check-quote="">
              {source.quote}
            </blockquote>
          )}
          {source.frame && <FrameView orgId={at.orgId} projectId={at.projectId} source={source} name={source.name ?? ''} frame={source.frame} />}
          {source.configRow && <ConfigCellView name={source.name ?? ''} cell={source.configRow} href={configTablesPath(at.orgSlug, at.projectKey, source.configRow.tableId)} />}
          {source.measurement && <MeasurementLines measurement={source.measurement} name={source.name ?? ''} pathname={pathname} />}
          {shared && <SharedLines source={{ ...source, shared }} orgSlug={at.orgSlug} isOn={sharedAnswering !== undefined} answering={sharedAnswering?.(item) ?? null} />}
        </div>
      ) : (
        <p data-check-hidden="">
          {source.notShared ? `${t('specs.knowledge.notShared.title')}.` : t(HIDDEN_KEYS[askedOf(source)])} {item.openers.length > 0 ? t('specs.sourcesToCheck.openers', { count: item.openers.length, names: item.openers.join(', ') }) : t('specs.sourcesToCheck.noOpeners')}
        </p>
      )}
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-foreground/70">
        {document.ownerName && <span className="min-w-0 wrap-anywhere" data-check-owner="">{t('specs.sourcesToCheck.owner', { name: document.ownerName })}</span>}
        {changedAt && !source.readable && <span>{t('specs.sourcesToCheck.changedOn', { date: formatDate(changedAt) })}</span>}
        {withdrawn && !source.readable && <span>{t('specs.knowledge.withdrawn.badge', { date: formatDate(withdrawn.at) })}</span>}
      </p>
      {(asks || actions.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {/* where the numbers speak against the lines, that button comes first */}
          {contrary && noLonger}
          {actions.map((action) => (
            <SecondaryButton
              key={action}
              disabled={busy}
              aria-disabled={busy}
              aria-label={t('specs.sourcesToCheck.actions.of', { action: t(ACTION_KEYS[action]), place: title })}
              onClick={(event) => onAction(action, item, event.currentTarget)}
              data-check-action={action}
            >
              {t(ACTION_KEYS[action])}
            </SecondaryButton>
          ))}
          {!contrary && noLonger}
          {asks && (
            <SecondaryButton disabled={busy} aria-disabled={busy} aria-label={t('specs.sourcesToCheck.actions.of', { action: t('specs.sourceQuestions.ask.action'), place: title })} onClick={() => onAsk(item)} data-check-action="ask">
              {t('specs.sourceQuestions.ask.action')}
            </SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}

/** The rows, or why there are none. */
export function CheckSection({ list, ...row }: { list: CheckList; onMore(): void; onRetry(): void } & Omit<SourceRowProps, 'item'>) {
  const { t } = useTranslation()
  const { onMore, onRetry, ...props } = row
  if (list.status === 'loading') return <SkeletonRows rows={3} label={t('specs.sourcesToCheck.loading')} />
  if (list.status === 'error') return <SpecsProblemNotice problem={sourceProblem(list.error)} onRetry={onRetry} />
  const { items, counts, nextCursor } = list.list
  // QAL-2: a difference about their lines says which side has to change, so nobody has to look at them until it did
  const decided = counts.decided !== undefined && (
    <p className={`text-label-sm wrap-anywhere${items.length === 0 ? ' max-w-xl' : ''}`} data-check-decided={counts.decided}>
      {t(items.length === 0 ? 'specs.sourcesToCheck.decided' : 'specs.sourcesToCheck.decidedMore', { count: counts.decided })}{' '}
      <ShellLink href={differencesPath(row.at.orgSlug, row.at.projectKey, '?show=decided')} className={SPECS_LINK}>{t('specs.differences.list.said.see')}</ShellLink>
    </p>
  )
  if (items.length === 0)
    return (
      <ProjectEmpty icon={FileCheck2} data-check-empty="">
        {decided || <p className="max-w-xl text-label-sm text-muted-foreground">{t('specs.sourcesToCheck.empty')}</p>}
      </ProjectEmpty>
    )
  return (
    <>
      <p className="text-label-sm" data-check-counts={`${counts.all}/${counts.approved}/${counts.hidden}`}>{countWords(counts).map((w) => t(w.key, w.values)).join(' ')}</p>
      {decided}
      <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-label={t('specs.sourcesToCheck.title')} data-check-list={items.length}>
        {items.map((item) => <SourceRow key={item.source.id} item={item} {...props} />)}
      </ul>
      {list.moreError != null && <SpecsProblemNotice problem={sourceProblem(list.moreError)} />}
      {nextCursor && <SecondaryButton className="self-center" onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-check-more="">{t(list.loadingMore ? 'specs.sourcesToCheck.loading' : 'specs.sourcesToCheck.more')}</SecondaryButton>}
    </>
  )
}

/** "Still right", with the note a person may add. */
export function StillRightDialog({ title, asked = 'change', contrary = null, busy, problem, onClose, onConfirm, Frame = SettingsDialog }: { title: string; asked?: Asked; contrary?: { text: string; code: string } | null; busy: boolean; problem: SpecsProblem | null; onClose(): void; onConfirm(note: string): void; Frame?: typeof SettingsDialog }) {
  const { t } = useTranslation()
  const id = useId()
  const [note, setNote] = useState('')
  const used = [...note.trim()].length
  const tooLong = used > L.confirmNoteChars
  return (
    <Frame
      name="source-still-right"
      title={t('specs.sourcesToCheck.confirm.title')}
      description={
        <>
          <p className="wrap-anywhere">{title}</p>
          <p>{t(CONFIRM_KEYS[asked])}</p>
          {contrary && <ContraryNumber contrary={contrary} />}
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (!busy && !tooLong) onConfirm(note.trim())
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || tooLong} aria-disabled={busy || tooLong} data-check-confirm="">{t(busy ? 'specs.sourcesToCheck.confirm.saving' : 'specs.sources.code.stillRight')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className="text-label-sm font-medium">{t('specs.sourcesToCheck.confirm.note')}</label>
        <textarea
          id={`${id}-note`}
          rows={3}
          autoFocus
          value={note}
          disabled={busy}
          maxLength={L.confirmNoteChars + 100}
          aria-invalid={tooLong || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setNote(event.target.value)}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${tooLong ? 'border-destructive' : 'border-border'}`}
          data-check-note=""
        />
        <p id={`${id}-hint`} className={`text-label-sm ${tooLong ? 'text-destructive' : 'text-foreground/70'}`}>{t('specs.sourcesToCheck.confirm.noteHint', { used, max: L.confirmNoteChars })}</p>
      </div>
      <SpecsProblemNotice problem={problem} />
    </Frame>
  )
}

type Open =
  | { action: 'confirm' | 'replace' | 'remove'; item: SourceToCheck }
  | { action: 'ask'; item: SourceToCheck }
  | { action: 'different'; item: SourceToCheck; source: SharedLinesProps['source'] }
  | { action: 'reopen'; item: SourceToCheck; step: StepView; steps: readonly StepView[] }
  | null

const documentOf = (search: string) => {
  const id = new URLSearchParams(search).get('document')
  return id && isDocumentId(id) ? id.toLowerCase() : null
}

function ToCheck({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const me = useSession().session?.user.id ?? ''
  const document = documentOf(useShellSearch())
  const [list, setList] = useState<CheckList>({ status: 'loading' })
  const [open, setOpen] = useState<Open>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  /** What the last action came to; `seq` so that the same sentence is said, and takes the focus, twice. */
  const [said, setSaid] = useState<{ words: Words; seq: number } | null>(null)
  const result = useRef<HTMLParagraphElement>(null)
  const reads = useRef(0)
  const loaded = useRef(0)
  const [frames, configTables] = [useFlag('specs.figma_frames', org.orgId), useFlag('specs.config_tables', org.orgId)]
  // a comment is named in its document, where they are listed
  const tickets = useTicketsCopied(client, org.orgId, project.id, open?.action === 'replace')
  const replaceKinds = useMemo(() => kindsToAdd({ comment: false, frame: frames, configRow: configTables, ticket: tickets }), [configTables, frames, tickets])
  const chat = useFlag('specs.agent_chat', org.orgId)
  const writes = useFlag('specs.agent_writes', org.orgId)
  const owners = useFlag(KNOWLEDGE_OWNERS_FLAG, org.orgId)
  const differences = useFlag(DIFFERENCES_FLAG, org.orgId)
  const sharedOn = useFlag(SHARED_REQUIREMENTS_FLAG, org.orgId)
  const at: Place = { orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key }

  const page = useCallback(
    (cursor: string | null) => client.call('specs.sources.toCheck', { params: { orgId: org.orgId, projectId: project.id }, query: { ...(document ? { document } : {}), ...(cursor ? { cursor } : {}) } }),
    [client, document, org.orgId, project.id],
  )
  const read = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      if (!quiet) setList({ status: 'loading' })
      try {
        // as many as were on the page: somebody who is far down the list stays there
        let next = await page(null)
        while (quiet && next.nextCursor && next.items.length < loaded.current && mine === reads.current) {
          const more = await page(next.nextCursor)
          next = { ...more, items: [...next.items, ...more.items.filter((i) => !next.items.some((had) => had.source.id === i.source.id))] }
        }
        if (mine === reads.current) setList({ status: 'ready', list: next, loadingMore: false, moreError: null })
      } catch (error) {
        // a quiet read that failed leaves the list as it is: the next change or a visit reads it again
        if (mine === reads.current && !quiet) setList({ status: 'error', error })
      }
    },
    [page],
  )
  useEffect(() => {
    void read(false)
    return () => {
      reads.current += 1
    }
  }, [read])
  useEffect(() => {
    loaded.current = list.status === 'ready' ? list.list.items.length : 0
  }, [list])
  const items = list.status === 'ready' ? list.list.items : null
  useProjectEventsOf(org.orgId, project.id, (event) => changesList(event, items ?? []), () => void read(true))
  useFrameWaits(useMemo(() => items?.map((item) => item.source) ?? [], [items]), () => void read(true))
  // the entry goes, and its button with it: the focus goes to what the action came to
  useEffect(() => {
    if (said) result.current?.focus()
  }, [said])

  const say = (words: Words) => setSaid((before) => ({ words, seq: (before?.seq ?? 0) + 1 }))
  const drop = (sourceId: string) => setList((now) => (now.status === 'ready' ? { ...now, list: without(now.list, sourceId) } : now))
  const close = () => {
    setOpen(null)
    setProblem(null)
  }

  async function more() {
    if (list.status !== 'ready' || !list.list.nextCursor || list.loadingMore) return
    const mine = reads.current
    setList({ ...list, loadingMore: true, moreError: null })
    try {
      const next = await page(list.list.nextCursor)
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, loadingMore: false, list: { ...next, items: [...now.list.items, ...next.items.filter((i) => !now.list.items.some((had) => had.source.id === i.source.id))] } } : now))
    } catch (moreError) {
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, loadingMore: false, moreError } : now))
    }
  }

  async function confirm(item: SourceToCheck, note: string) {
    const changedAt = changedAtOf(item.source)
    if (busy || changedAt === null) return
    setBusy(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.sources.confirm', { params: { orgId: org.orgId, documentId: item.document.id, sourceId: item.source.id }, body: { changedAt, ...(note ? { note } : {}) } })
      close()
      drop(item.source.id)
      say(confirmedWords(answer, me, placeOfItem(item, at, t).place, askedOf(item.source)))
    } catch (error) {
      const refused = sourceProblem(error)
      // somebody took the source away: the entry is gone, and the page says who did it
      if (refused.key === 'specs.sources.errors.removedBy' || refused.key === 'specs.sources.errors.removed') {
        close()
        drop(item.source.id)
        say(refused)
      } else setProblem(refused)
      void read(true)
    } finally {
      setBusy(false)
    }
  }

  /** QAL-2: the entry becomes a difference, and its page is where somebody says which side is right. */
  async function noLonger(item: SourceToCheck) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      navigateShell(differencePath(org.slug, project.key, await differenceFromSource(client, org.orgId, item.document.id, item.source)))
    } catch (error) {
      say(sourceProblem(error))
      void read(true)
    } finally {
      setBusy(false)
    }
  }

  /** The reopen dialog names what is reopened with the phase: the spec's approvals as they are now. */
  async function askToReopen(item: SourceToCheck) {
    const { specId, phase } = item.document
    if (busy || !specId || !phase) return
    setBusy(true)
    setProblem(null)
    try {
      const steps = stepsOf(await client.call('specs.approvals.get', { params: { orgId: org.orgId, specId } }), nameWords(t))
      const step = steps.find((s) => s.phase === phase)
      if (step?.actions.includes('reopen')) setOpen({ action: 'reopen', item, step, steps })
      else {
        // reopened by somebody else meanwhile, or no longer this person's to do
        say({ key: step?.state === 'approved' ? 'specs.project.errors.forbidden' : 'specs.sourcesToCheck.done.reopenedMeanwhile', values: { place: placeOfItem(item, at, t).document } })
        void read(true)
      }
    } catch (error) {
      setProblem(approvalProblem(error))
    } finally {
      setBusy(false)
    }
  }

  /** SGN-6: the entry goes once it is decided; a suggestion waits in the document. */
  function answered(item: SourceToCheck, { words, isDecided }: SharedOutcome) {
    if (isDecided) drop(item.source.id)
    say(words)
    void read(true)
  }
  const sharedAnswering = (item: SourceToCheck): SharedAnswering => ({
    client,
    orgId: org.orgId,
    documentId: item.document.id,
    maySuggest: item.allowed.includes('suggest'),
    mayConfirm: item.allowed.includes('confirm'),
    onShow: (suggestionId) => {
      const href = documentSuggestionHref(item, at, suggestionId)
      if (href) navigateShell(href)
    },
    onDifferent: () => {
      const { shared } = item.source
      if (shared) setOpen({ action: 'different', item, source: { ...item.source, shared } })
    },
    onDone: (outcome) => answered(item, outcome),
    onStale: () => void read(true),
  })

  function act(action: SourceCheckAction, item: SourceToCheck, from: HTMLElement) {
    setProblem(null)
    if (action === 'confirm' || action === 'replace' || action === 'remove') setOpen({ action, item })
    else if (action === 'reopen') void askToReopen(item)
    else {
      const { document: name, place } = placeOfItem(item, at, t)
      const ref = { kind: 'document' as const, id: item.document.id }
      const label = documentLabel({ title: item.document.title, specTitle: item.document.specTitle })
      void openChatWithSkill({ orgId: org.orgId, projectId: project.id, request: t(REQUEST_KEYS[askedOf(item.source)], { place, document: name }), source: null, reference: { key: referenceKey(ref), ref, kind: 'document', label }, from })
    }
  }

  const title = open ? placeOfItem(open.item, at, t) : null
  const oneOnly = (
    <p className="text-label-sm" data-check-document={document}>
      {t('specs.sourcesToCheck.oneDocument')} <ShellLink href={sourcesToCheckPath(org.slug, project.key)} className={SPECS_LINK} data-check-all="">{t('specs.sourcesToCheck.showAll')}</ShellLink>
    </p>
  )
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="sourcesToCheck"
      own={{ fact: t('specs.sourcesToCheck.fact'), entries: [owners && { id: 'questions', label: t('specs.sourceQuestions.list.link'), icon: MessageCircleQuestion, href: sourceQuestionsPath(org.slug, project.key), data: { 'data-check-questions': '' } }] }}
    >
      <section className={`flex min-w-0 flex-col ${newScreens ? 'gap-2.5' : 'gap-5'}`} aria-labelledby={`${id}-title`} data-sources-to-check-page="">
        {newScreens ? (
          <h2 id={`${id}-title`} className="sr-only">{t('specs.sourcesToCheck.title')}</h2>
        ) : (
          <div className="specs-intro flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.sourcesToCheck.title')}</h2>
            <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.sourcesToCheck.intro')}</p>
            {owners && (
              <p className="text-label-sm"><ShellLink href={sourceQuestionsPath(org.slug, project.key)} className="-mx-2 inline-flex items-center rounded-lg px-2 py-1.5 font-medium text-accent hover:bg-accent-tint focus-visible:bg-accent-tint" data-check-questions="">{t('specs.sourceQuestions.list.link')}</ShellLink></p>
            )}
            {document && oneOnly}
          </div>
        )}
        {newScreens && document && oneOnly}
        <p ref={result} role="status" tabIndex={-1} className="rounded-md bg-accent/10 px-3 py-2 text-label-sm outline-none wrap-anywhere empty:hidden" data-check-said="">
          {said ? t(said.words.key, said.words.values) : ''}
        </p>
        {!open && <SpecsProblemNotice problem={problem} />}
        <CheckSection list={list} at={at} agent={chat && writes} busy={busy} onAction={act} onMore={() => void more()} onRetry={() => void read(false)} {...(sharedOn ? { sharedAnswering } : {})} {...(differences ? { onNoLonger: (item: SourceToCheck) => void noLonger(item) } : {})} {...(owners && project.allowed.includes('document.comment') ? { onAsk: (item: SourceToCheck) => setOpen({ action: 'ask', item }) } : {})} />
      </section>
      {open?.action === 'confirm' && <StillRightDialog title={`${title!.document}, ${title!.place}`} asked={askedOf(open.item.source)} contrary={contraryOf(open.item.source)} busy={busy} problem={problem} onClose={close} onConfirm={(note) => void confirm(open.item, note)} />}
      {open?.action === 'ask' && (
        <AskOwnerDialog
          client={client}
          orgId={org.orgId}
          source={open.item.source}
          place={`${title!.document}, ${title!.place}`}
          hrefOf={(threadId) => documentThreadHref(open.item, at, threadId)}
          onAsked={(thread) => {
            close()
            say(askedOfWords(thread, t))
          }}
          onClose={close}
        />
      )}
      {open?.action === 'different' && (
        <DifferentAnswer
          client={client}
          orgId={org.orgId}
          documentId={open.item.document.id}
          source={open.source}
          current={items?.find((item) => item.source.id === open.source.id)?.source}
          onDone={(outcome) => {
            close()
            answered(open.item, outcome)
          }}
          onStale={() => void read(true)}
          onClose={close}
        />
      )}
      {open?.action === 'replace' && (
        <AddSourceDialog
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          documentId={open.item.document.id}
          kinds={replaceKinds}
          places={[placeOfSource(open.item.source)]}
          place={open.item.source.anchor}
          comments={[]}
          instead={{ id: open.item.source.id, name: open.item.source.name ?? title!.place }}
          onAdded={() => {
            close()
            drop(open.item.source.id)
            say({ key: 'specs.sources.replace.done', values: { place: title!.place } })
          }}
          onClose={close}
        />
      )}
      {open?.action === 'reopen' && (
        <ReopenDialog
          target={{ client, orgId: org.orgId, specId: open.item.document.specId! }}
          step={open.step}
          also={alsoReopened(open.steps, open.step)}
          contracts={contractsReopened(open.steps, open.step)}
          onClose={close}
          onDone={() => {
            close()
            if (title?.href) navigateShell(title.href)
            else void read(true)
          }}
        />
      )}
      {open?.action === 'remove' && (
        <ConfirmDialog
          name="remove-source"
          title={t('specs.sources.removeTitle')}
          description={t('specs.sources.removeText', { name: open.item.source.name ?? title!.place })}
          confirmLabel={t('specs.sources.remove')}
          busyLabel={t('specs.sources.removing')}
          danger
          describe={sourceProblem}
          onClose={close}
          onConfirm={async () => {
            await client.call('specs.sources.remove', { params: { orgId: org.orgId, documentId: open.item.document.id, sourceId: open.item.source.id } })
            close()
            drop(open.item.source.id)
            say({ key: 'specs.sources.removed' })
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function SourcesToCheckPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ToCheck key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
