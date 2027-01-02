/**
 * **Choose quality targets** (SCP-5): the questions of the catalogue for one kind of system, by topic. Each is answered
 * with numbers (its sentence is shown as it is filled in, and becomes a criterion), called not relevant with a reason,
 * or left alone. The usual values stand beside the question with their source; a question without one says so.
 *
 * What the person typed stays until it is in the document, also when the dialog is closed and opened again
 * (`open-state.ts`). In Suggesting the same button makes suggestions.
 */
import { SPECS_LINK } from '../components/specs-styles'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AiTestSetSummary } from '@nexgile/platform-client'
import { TEST_SET_WORDS } from '@nexgile/spec-model/ai-behavior'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { QUALITY_SYSTEM_NAMES, QUALITY_SYSTEMS, type QualitySystem, type QualityTopic } from '@nexgile/spec-model/quality-catalogue'
import {
  exampleOfBlank,
  fillQualitySentence, writeQualityNumber,
  QUALITY_ANSWER_MAX_CHARS,
  QUALITY_PROOF_MAX_CHARS,
  QUALITY_REASON_MAX_CHARS,
  usualFor,
  type OrgQualityEntry,
  type QualityAnswerIssue,
} from '@nexgile/spec-model/quality-entries'
import { qualityTargetsOf } from '@nexgile/spec-model/quality-targets'
import { serializeSpecDoc } from '@nexgile/spec-editor'
import { qualitySectionPending } from '@nexgile/spec-editor/quality-section'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { languageOfDocument } from '../checks/requirement-insert'
import { loadStandard, type InsertStandard } from '../checks/id-style'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { suggestsOnServer, writeInDocument } from '../suggestions/written'
import { useProjectTestSets } from '../tests/ai/test-sets'
import { organisationQuality, type OrganisationQuality } from './catalogue'
import { insertQualityTargets } from './insert'
import { answered, calledOf, change, choose, counts, inDocument, ISSUE_KEYS, startDraft, startDraftOf, topicsFor, type EntryDraft, type InDocument, type QualityDraft } from './model'
import { SYSTEM_KEYS, TOPIC_KEYS } from './labels'
import { draftOf, keepDraft } from './open-state'

export const CALLED_MAX_CHARS = 100

export interface QualityFormProps {
  quality: OrganisationQuality
  language: SpecLanguage
  draft: QualityDraft
  says: ReadonlyMap<string, InDocument>
  /** The issues to show; empty until somebody pressed the button. */
  issues: readonly QualityAnswerIssue[]
  calledMissing: boolean
  openTopics: ReadonlySet<QualityTopic>
  /** The topic the person came for: it is the first one, and is named while no kind of system is chosen. */
  first?: QualityTopic | null
  /** DSI-7: the project's test sets, offered for a target about the answers of an AI. */
  testSets?: readonly Pick<AiTestSetSummary, 'name'>[]
  onDraft(next: QualityDraft): void
  onTopic(topic: QualityTopic, open: boolean): void
}

const TOGGLE = 'min-h-9 rounded-md border px-3 py-1 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'
const pressed = (on: boolean) => `${TOGGLE} ${on ? 'border-accent bg-accent-tint font-medium' : 'border-border hover:bg-foreground/[0.06]'}`

/** The question, its usual values and how it is tested; then what the person makes of it. */
function QuestionCard({ entry, language, system, called, draft, said, issues, testSets, onChoose, onChange }: {
  entry: OrgQualityEntry
  language: SpecLanguage
  system: QualitySystem
  called: string
  draft: EntryDraft | undefined
  said: InDocument | undefined
  issues: readonly QualityAnswerIssue[]
  testSets: readonly Pick<AiTestSetSummary, 'name'>[]
  onChoose(choice: EntryDraft['choice'] | null): void
  onChange(patch: Partial<Omit<EntryDraft, 'choice'>>): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const usual = usualFor(entry, system)
  const words = (issue: QualityAnswerIssue, min?: number, max?: number) => t(ISSUE_KEYS[issue.problem], { word: issue.detail ?? '', min, max, example: writeQualityNumber(99.5, language) })
  const ofBlank = (blank: string) => issues.find((i) => i.blank === blank)
  const own = issues.filter((i) => i.blank === undefined && i.problem !== 'no_reason')
  const noReason = issues.find((i) => i.problem === 'no_reason')
  const isAi = entry.topic === 'ai_answers'
  const preview = draft?.choice === 'target' ? fillQualitySentence(entry, { language, answers: draft.answers, called })?.text : undefined
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 sm:p-4" data-quality-entry={entry.id} data-quality-choice={draft?.choice ?? ''}>
      <div className="flex min-w-0 flex-col gap-1">
        <h4 id={`${id}-name`} className="text-label-sm font-semibold wrap-anywhere">{entry.name.en ?? entry.name[language]}</h4>
        <p className="text-label-sm wrap-anywhere">{entry.question}</p>
        {usual.length === 0 ? (
          <p className="text-label-sm text-foreground/70" data-quality-usual="0">{t('specs.quality.noUsual')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5" data-quality-usual={usual.length}>
            {usual.map((u) => (
              <li key={u.text} className="text-label-sm text-foreground/70 wrap-anywhere">
                {t('specs.quality.usual', { text: u.text })}{' '}
                <a href={u.source.url} target="_blank" rel="noreferrer noopener" className={SPECS_LINK}>
                  {u.source.title}
                </a>
              </li>
            ))}
          </ul>
        )}
        <p className="text-label-sm text-foreground/70 wrap-anywhere">{t('specs.quality.testedBy', { proof: entry.proof })}</p>
        {said && (
          <p className="text-label-sm wrap-anywhere" data-quality-said={said.kind}>
            {said.kind === 'target'
              ? t('specs.quality.said.target', { ids: said.criterionIds.join(', '), count: said.criterionIds.length })
              : said.reason
                ? t('specs.quality.said.notRelevant', { reason: said.reason })
                : t('specs.quality.said.notRelevantNoReason')}
          </p>
        )}
      </div>
      <div role="group" aria-labelledby={`${id}-name`} className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={draft?.choice === 'target'} className={pressed(draft?.choice === 'target')} onClick={() => onChoose(draft?.choice === 'target' ? null : 'target')} data-quality-set="">
          {t('specs.quality.setTarget')}
        </button>
        <button type="button" aria-pressed={draft?.choice === 'not_relevant'} disabled={said !== undefined && draft?.choice !== 'not_relevant'} className={pressed(draft?.choice === 'not_relevant')} onClick={() => onChoose(draft?.choice === 'not_relevant' ? null : 'not_relevant')} data-quality-skip="">
          {t('specs.quality.notRelevant')}
        </button>
      </div>
      {draft?.choice === 'target' && (
        <div role="group" aria-labelledby={`${id}-name`} className="flex min-w-0 flex-col gap-3">
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {entry.blanks.map((blank) => {
              const issue = ofBlank(blank.id)
              const example = exampleOfBlank(blank, language)
              return (
                <div key={blank.id} className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={`${id}-${blank.id}`} className="text-label-sm font-medium wrap-anywhere">{blank.label}</label>
                  <input
                    id={`${id}-${blank.id}`}
                    value={draft.answers[blank.id] ?? ''}
                    inputMode={blank.kind === 'number' ? 'decimal' : undefined}
                    lang={blank.kind === 'text' ? language : undefined}
                    maxLength={QUALITY_ANSWER_MAX_CHARS}
                    // The browser's own list of earlier words would take the first Escape of the dialog
                    autoComplete="off"
                    placeholder={t('specs.quality.example', { example })}
                    aria-invalid={issue ? true : undefined}
                    aria-describedby={issue ? `${id}-${blank.id}-problem` : undefined}
                    onChange={(event) => onChange({ answers: { ...draft.answers, [blank.id]: event.target.value } })}
                    className={SPECS_FIELD}
                    data-quality-blank={blank.id}
                  />
                  {issue && <p id={`${id}-${blank.id}-problem`} className="text-label-sm text-destructive" data-quality-problem={issue.problem}>{words(issue, blank.min ?? 0, blank.max)}</p>}
                </div>
              )
            })}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-proof`} className="text-label-sm font-medium">{t('specs.quality.measuredBy')}</label>
            <input
              id={`${id}-proof`}
              value={draft.measuredBy}
              lang={language}
              maxLength={QUALITY_PROOF_MAX_CHARS}
              autoComplete="off"
              list={isAi && testSets.length > 0 ? `${id}-test-sets` : undefined}
              aria-describedby={`${id}-proof-hint`}
              onChange={(event) => onChange({ measuredBy: event.target.value })}
              className={SPECS_FIELD}
              data-quality-measured=""
            />
            {isAi && testSets.length > 0 && <datalist id={`${id}-test-sets`}>{testSets.map((s) => <option key={s.name} value={`${TEST_SET_WORDS[language]} ${s.name}`} />)}</datalist>}
            <p id={`${id}-proof-hint`} className="text-label-sm text-foreground/70">{t(isAi ? 'specs.ai.measuredByHint' : 'specs.quality.measuredByHint', { words: TEST_SET_WORDS[language] })}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-label-sm font-medium">{t('specs.quality.preview')}</span>
            <code lang={language} className="rounded-md bg-foreground/[0.04] p-2 font-mono text-label-sm wrap-anywhere" data-quality-preview="">{preview}</code>
            {own.map((issue) => <p key={issue.problem + (issue.detail ?? '')} className="text-label-sm text-destructive" data-quality-problem={issue.problem}>{words(issue)}</p>)}
          </div>
        </div>
      )}
      {draft?.choice === 'not_relevant' && (
        <div role="group" aria-labelledby={`${id}-name`} className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.quality.reason')}</label>
          <textarea
            id={`${id}-reason`}
            rows={2}
            value={draft.reason}
            lang={language}
            maxLength={QUALITY_REASON_MAX_CHARS}
            aria-invalid={noReason ? true : undefined}
            aria-describedby={noReason ? `${id}-reason-problem` : undefined}
            onChange={(event) => onChange({ reason: event.target.value })}
            className={`${SPECS_FIELD} py-2`}
            data-quality-reason=""
          />
          {noReason && <p id={`${id}-reason-problem`} className="text-label-sm text-destructive" data-quality-problem="no_reason">{words(noReason)}</p>}
          {own.map((issue) => <p key={issue.problem} className="text-label-sm text-destructive" data-quality-problem={issue.problem}>{words(issue)}</p>)}
        </div>
      )}
    </li>
  )
}

/** The dialog's fields, without its reads and its button (unit tests render it with `react-dom/server`). */
export function QualityForm({ quality, language, draft, says, issues, calledMissing, openTopics, first = null, testSets = [], onDraft, onTopic }: QualityFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const called = calledOf(draft, language)
  const { groups, leftOut } = useMemo(() => {
    if (!draft.system) return { groups: [], leftOut: 0 }
    const found = topicsFor(quality.entries, draft.system, language)
    return { ...found, groups: [...found.groups.filter((g) => g.topic === first), ...found.groups.filter((g) => g.topic !== first)] }
  }, [draft.system, first, language, quality.entries])
  return (
    <>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-system`} className="text-label-sm font-medium">{t('specs.quality.kindOfSystem')}</label>
          <select id={`${id}-system`} value={draft.system ?? ''} onChange={(event) => onDraft({ ...draft, system: (event.target.value || null) as QualitySystem | null, called: null })} className={SPECS_FIELD} data-quality-system="">
            <option value="">{t('specs.quality.chooseSystem')}</option>
            {QUALITY_SYSTEMS.map((system) => <option key={system} value={system}>{t(SYSTEM_KEYS[system])}</option>)}
          </select>
        </div>
        {draft.system && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-called`} className="text-label-sm font-medium">{t('specs.quality.called')}</label>
            <input
              id={`${id}-called`}
              value={called}
              lang={language}
              maxLength={CALLED_MAX_CHARS}
              autoComplete="off"
              aria-invalid={calledMissing ? true : undefined}
              aria-describedby={calledMissing ? `${id}-called-problem` : language === 'en' ? undefined : `${id}-called-hint`}
              onChange={(event) => onDraft({ ...draft, called: event.target.value })}
              className={SPECS_FIELD}
              data-quality-called=""
            />
            {calledMissing && <p id={`${id}-called-problem`} className="text-label-sm text-destructive" data-quality-problem="called">{t('specs.quality.problem.called')}</p>}
            {!calledMissing && language !== 'en' && <p id={`${id}-called-hint`} className="text-label-sm text-foreground/70">{t('specs.quality.calledHint', { example: calledOf({ called: null, system: draft.system }, language) })}</p>}
          </div>
        )}
      </div>
      {!draft.system && first && <p className="text-label-sm" data-quality-first="">{t('specs.quality.systemFirst', { topic: t(TOPIC_KEYS[first]) })}</p>}
      {draft.system && groups.length === 0 && <p className="text-label-sm" data-quality-none="">{t('specs.quality.noQuestions')}</p>}
      {groups.map((group) => {
        const chosen = group.entries.filter((e) => draft.entries[e.id]).length
        return (
          <details
            key={group.topic}
            open={openTopics.has(group.topic)}
            onToggle={(event) => onTopic(group.topic, event.currentTarget.open)}
            className="min-w-0 rounded-lg border border-border"
            data-quality-topic={group.topic}
          >
            <summary className="cursor-pointer rounded-lg px-3 py-2.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:px-4">
              {t(TOPIC_KEYS[group.topic])}{' '}
              <span className="font-normal text-foreground/70">
                {chosen > 0 ? t('specs.quality.topicAnswered', { done: chosen, count: group.entries.length }) : t('specs.quality.topicCount', { count: group.entries.length })}
              </span>
            </summary>
            {/* (a closed topic's fields are not in the page: seven kinds of system have up to 40 questions) */}
            {openTopics.has(group.topic) && (
              <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
                {group.entries.map((entry) => (
                  <QuestionCard
                    key={entry.id}
                    entry={entry}
                    language={language}
                    system={draft.system!}
                    called={called}
                    draft={draft.entries[entry.id]}
                    said={says.get(entry.id)}
                    issues={issues.filter((i) => i.entry === entry.id)}
                    testSets={testSets}
                    onChoose={(choice) => onDraft(choose(draft, entry.id, choice))}
                    onChange={(patch) => onDraft(change(draft, entry.id, patch))}
                  />
                ))}
              </ul>
            )}
          </details>
        )
      })}
      {leftOut > 0 && <p className="text-label-sm text-foreground/70" data-quality-left-out={leftOut}>{t('specs.quality.leftOut', { count: leftOut })}</p>}
    </>
  )
}

type Loaded = { status: 'loading' } | { status: 'ready'; quality: OrganisationQuality; standard: InsertStandard } | { status: 'error'; error: unknown }

export interface QualityTargetsDialogProps {
  ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'kind' | 'mode' | 'editor' | 'part'>
  /** The topic to open with: a finding of the checks asked for it. */
  topic: QualityTopic | null
  /** The organisation's page of the questions; absent: no link. */
  entriesHref?: string
  /** IMP-8: what was measured of today's system; absent: no link. */
  measurementsHref?: string
  /** **Let the agent ask**, where the agent and its skill are there. */
  onAskAgent?: () => void
  onClose(): void
  /** The targets are in the document. */
  onDone(): void
  client?: SpecsClient
}

export default function QualityTargetsDialog({ ctx, topic, entriesHref, measurementsHref, onAskAgent, onClose, onDone, client = platform }: QualityTargetsDialogProps) {
  const { t } = useTranslation()
  const { editor, orgId, projectId, documentId } = ctx
  const kind = ctx.kind === 'product' ? 'product' : 'requirements'
  const suggesting = ctx.mode === 'suggesting'
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [openTopics, setOpenTopics] = useState<ReadonlySet<QualityTopic>>(() => new Set(topic ? [topic] : []))
  const [checked, setChecked] = useState(0)
  /** Why nothing was written, as an i18n key. */
  const [failed, setFailed] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const testSets = useProjectTestSets(orgId, ctx.part ? null : projectId, client)

  useEffect(() => {
    let live = true
    setLoaded({ status: 'loading' })
    Promise.all([organisationQuality(client, orgId), loadStandard(orgId, projectId, client)]).then(
      ([quality, standard]) => live && setLoaded({ status: 'ready', quality, standard }),
      (error) => live && setLoaded({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, round])

  const state = editor && !editor.isDestroyed ? editor.state : null
  const standard = loaded.status === 'ready' ? loaded.standard : null
  // the document as it is while the dialog is open: others may write in it
  const doc = state?.doc ?? null
  const language = useMemo(() => (doc && standard ? languageOfDocument(doc, standard.language) : 'en'), [doc, standard])
  const says = useMemo(() => (doc && loaded.status === 'ready' ? inDocument(loaded.quality.entries, qualityTargetsOf(serializeSpecDoc(doc), { language })) : new Map<string, InDocument>()), [doc, language, loaded])
  const waiting = doc ? qualitySectionPending(doc) : null
  // what was typed before, else the kind of system the document names and what its criteria call the system
  const [draft, setDraft] = useState<QualityDraft>(() => draftOf(documentId) ?? (doc ? startDraftOf(serializeSpecDoc(doc), language) : startDraft({ system: null })))
  const onDraft = (next: QualityDraft) => {
    keepDraft(documentId, next)
    setDraft(next)
  }

  const entries = loaded.status === 'ready' ? loaded.quality.entries : []
  const out = checked > 0 ? answered(entries, draft, language) : null
  const calledMissing = checked > 0 && !calledOf(draft, language).trim()
  const count = counts(entries, draft, language)

  // the first field with a problem gets the focus, once its topic is open
  useEffect(() => {
    if (checked > 0) body.current?.closest('dialog')?.querySelector<HTMLElement>('[aria-invalid="true"], [data-quality-problem]')?.focus()
  }, [checked])

  // a finding asked for a topic: its questions are what the person came for
  const ready = loaded.status === 'ready'
  useEffect(() => {
    if (ready && topic && draft.system) body.current?.closest('dialog')?.querySelector<HTMLElement>(`[data-quality-topic="${topic}"] summary`)?.focus()
    // (once, when the questions are there)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  async function submit() {
    if (isSending || loaded.status !== 'ready' || !draft.system || count.targets + count.notRelevant === 0) return
    setFailed(null)
    const made = answered(entries, draft, language)
    if (made.issues.length > 0 || !calledOf(draft, language).trim()) {
      const topics = made.issues.flatMap((i) => entries.find((e) => e.id === i.entry)?.topic ?? [])
      setOpenTopics((now) => new Set([...now, ...topics]))
      setChecked((n) => n + 1)
      return
    }
    if (!editor || editor.isDestroyed || !editor.isEditable) return setFailed('specs.quality.errors.readOnly')
    // the server takes one suggestion at a time: all of this is one then
    const one = suggestsOnServer(editor) ? crypto.randomUUID() : null
    let insertion: ReturnType<typeof insertQualityTargets>
    try {
      insertion = insertQualityTargets(
        editor.state,
        kind,
        { language, idStyle: loaded.standard.requirementIds, system: QUALITY_SYSTEM_NAMES[draft.system].name[language], targets: made.targets, notRelevant: made.notRelevant },
        suggesting ? () => one ?? crypto.randomUUID() : undefined,
      )
    } catch {
      return setFailed('specs.quality.errors.readOnly')
    }
    if (!insertion) return setFailed('specs.quality.errors.pending')
    setIsSending(true)
    const not = await writeInDocument(editor, { orgId, documentId }, insertion.tr, insertion.suggestionIds, client)
    setIsSending(false)
    if (not) return setFailed(not === 'readOnly' ? 'specs.quality.errors.readOnly' : not)
    keepDraft(documentId, null)
    onDone()
  }

  const off = loaded.status === 'ready' && !loaded.quality.enabled
  const nothing = count.targets + count.notRelevant === 0
  return (
    <SettingsDialog
      name="quality-targets"
      wide="lg"
      scrollBody
      title={t('specs.quality.title')}
      description={<p>{t('specs.quality.intro')}</p>}
      onClose={onClose}
      busy={isSending}
      onSubmit={() => void submit()}
      actions={
        <>
          <p className="me-auto self-center text-label-sm text-foreground/70" role="status" data-quality-counts={`${count.targets}/${count.notRelevant}`}>
            {nothing ? t('specs.quality.nothingYet') : `${t('specs.quality.targets', { count: count.targets })}, ${t('specs.quality.notRelevantCount', { count: count.notRelevant })}`}
          </p>
          <SecondaryButton onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!ready || off || nothing} aria-disabled={!ready || off || nothing} data-quality-submit="">{t(suggesting ? 'specs.quality.suggest' : 'specs.quality.add')}</PrimaryButton>
        </>
      }
    >
      <div ref={body} className="flex min-w-0 flex-col gap-4" data-quality-language={language}>
        {(onAskAgent || entriesHref || measurementsHref) && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
            {onAskAgent && <SecondaryButton onClick={onAskAgent} data-quality-ask-agent="">{t('specs.quality.askAgent')}</SecondaryButton>}
            {entriesHref && <ShellLink href={entriesHref} className="underline underline-offset-2" data-quality-entries-link="">{t('specs.quality.entriesLink')}</ShellLink>}
            {measurementsHref && <ShellLink href={measurementsHref} className="underline underline-offset-2" data-quality-measurements-link="">{t('specs.quality.measurementsLink')}</ShellLink>}
          </div>
        )}
        {failed && <Notice>{t(failed)}</Notice>}
        {waiting !== null && failed !== 'specs.quality.errors.pending' && <Notice tone="info">{t('specs.quality.errors.pending')}</Notice>}
        {loaded.status === 'loading' && <SkeletonRows rows={3} label={t('specs.quality.loading')} />}
        {loaded.status === 'error' && <SpecsProblemNotice problem={specsProblem(loaded.error)} onRetry={() => setRound((n) => n + 1)} />}
        {off && <Notice tone="info">{t('web.flags.disabled')}</Notice>}
        {loaded.status === 'ready' && !off && (
          <QualityForm
            quality={loaded.quality}
            language={language}
            draft={draft}
            says={says}
            issues={out?.issues ?? []}
            calledMissing={calledMissing}
            openTopics={openTopics}
            first={topic}
            testSets={testSets ?? []}
            onDraft={onDraft}
            onTopic={(name, open) => setOpenTopics((now) => {
              if (now.has(name) === open) return now
              const next = new Set(now)
              if (open) next.add(name)
              else next.delete(name)
              return next
            })}
          />
        )}
      </div>
    </SettingsDialog>
  )
}
