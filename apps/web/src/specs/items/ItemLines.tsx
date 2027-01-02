/**
 * The lines that say when an item is done (WRK-2), each with its tests (WRK-3): its own lines, then the criteria of the requirements it is for.
 *
 * - The circle is a person's: they press it when the line holds. A test that passes says so and offers the tick, and so does a line that held
 *   when Cowork tried it in the running application (CWK-4), with the way to that run; nothing else sets one. Once the item is done, a line
 *   that held has its check mark and asks for nothing more: an empty circle beside "held" looks like work that is left (QAL-1).
 * - The chip says how many tests check the line and how they went ("2 tests, 1 failed"). It opens the list of them under the line: each with
 *   its last result, when, where and in which version, and the way to its evidence. Whoever may write tests links one there,
 *   takes one off, or says that one still fits a line that was worded anew.
 * - While tests are off, or not for this person, the lines stand alone. When they cannot be read, one sentence says so.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CircleCheck, Circle, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LineTest, LineTests, TestCaseSummary, WorkItemDetail, WorkItemLine } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useKeptOpen } from '../../shell/kept-place'
import { CommentMarkdown } from '../comments/markdown'
import { FOUND_MORE } from '../components/FoundMore'
import { ShellLink } from '../components/parts'
import { cloudRunPath, testCasePath, testRunPath } from '../paths'
import type { TestsProblem } from '../tests/errors'
import { CaseStatusBadge, FIELD, ResultBadge } from '../tests/parts'
import { NO_EXECUTION_FILTERS, runPageSearch } from '../tests/runs-model'
import { lineChip, lineKey, linesOfItem, linesToDraft, lineToSend, passedWords, tickOf, triedWords, type ItemLine } from './line-tests'
import type { LineTestsState } from './use-line-tests'

/** What can be done with the tests of the lines; `state` null: nothing is said about tests. */
export interface LinesTests {
  state: LineTestsState | null
  /** Asks the agent to draft a test for each of these lines; null: there is no agent for this person. */
  onDraft: ((lines: readonly LineTests[], from: Element | null) => void) | null
  /** The first test cases of the project whose title or key has these words; `isMore`: there are others. */
  find(words: string, signal: AbortSignal): Promise<{ items: readonly TestCaseSummary[]; isMore: boolean }>
}

export interface ItemLinesProps {
  item: Pick<WorkItemDetail, 'key' | 'status' | 'description' | 'criteria' | 'ticks'>
  orgSlug: string
  projectKey: string
  /** Without the item's own lines while they are being written. */
  withOwn: boolean
  tests: LinesTests
  /** A person ticks a line, or takes the tick off; null: this person may not. */
  onTick: ((line: WorkItemLine, isTicked: boolean) => Promise<void>) | null
  now: number
  locale: string
}

export function ItemLines({ item, withOwn, tests, ...rest }: ItemLinesProps) {
  const { t } = useTranslation()
  const lines = linesOfItem(item).filter((line) => withOwn || line.criterion !== null)
  if (lines.length === 0) return null
  const { state } = tests
  const own = withOwn ? item.description.acceptance.length : 0
  return (
    <>
      {state?.status === 'error' && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-label-sm text-secondary" data-item-tests-failed="">
          {t('specs.workItems.lines.unread')}
          <SecondaryButton className="h-7 !px-2 text-label-sm" onClick={state.retry}>{t('specs.workItems.context.retry')}</SecondaryButton>
        </p>
      )}
      <ul className="item-criteria" data-item-criteria={lines.length} aria-busy={state?.status === 'loading' || undefined}>
        {lines.map((line, i) => (
          // the same words twice are two lines
          <Line key={i < own ? `own:${i}` : lineKey(line)} at={i < own ? i + 1 : null} line={line} also={item.criteria.find(({ id }) => id === line.criterion)?.alsoOn?.map(({ key }) => key) ?? []} tick={tickOf(item, line)} itemKey={item.key} isDone={item.status === 'done'} tests={tests} {...rest} />
        ))}
      </ul>
    </>
  )
}

function Line({ at, line, also, tick, itemKey, isDone, tests, onTick, now, locale, orgSlug, projectKey }: Pick<ItemLinesProps, 'tests' | 'onTick' | 'now' | 'locale' | 'orgSlug' | 'projectKey'> & { at: number | null; line: ItemLine; itemKey: string; isDone: boolean; also: readonly string[]; tick: ReturnType<typeof tickOf> }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useKeptOpen(`line.${at ?? line.criterion}`)
  /** What was pressed shows at once; the answer says how it is. */
  const [pressed, setPressed] = useState<boolean | null>(null)
  /** Why a change of its tests was refused. It is kept here: the line may get other words in the same moment. */
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const { state } = tests
  const read = state?.of(line) ?? null
  // The tests of a line that was just written anew are read a moment later: until then it shows those it had
  const before = useRef(read)
  useEffect(() => {
    if (read) before.current = read
  }, [read])
  const found = read ?? (state?.status === 'ready' ? before.current : null)
  const isTicked = pressed ?? tick !== null
  const sent = lineToSend(line)
  const press = onTick && sent ? () => {
    if (pressed !== null) return
    setPressed(!isTicked)
    void onTick(sent, !isTicked).finally(() => setPressed(null))
  } : null
  const passed = found && !isTicked ? passedWords(found, t, now, locale) : null
  const tried = found && triedWords(found, isTicked, t, now, locale)
  const isHeld = isDone && !isTicked && (passed !== null || tried?.holds === true)
  const by = tick && t('specs.workItems.lines.tickedBy', { name: tick.by?.name ?? t('specs.workItems.formerMember'), when: relativeTime(tick.at, now, locale) ?? '' })
  const chip = found && lineChip(found, t, locale)
  return (
    <li {...(at ? { 'data-item-line': at } : { 'data-item-criterion': line.criterion })} data-ticked={isTicked || undefined}>
      {isHeld ? (
        <span className="item-tick" data-item-held=""><CircleCheck aria-hidden="true" /></span>
      ) : press ? (
        <button type="button" role="checkbox" aria-checked={isTicked} aria-labelledby={`${id}-text`} aria-describedby={by ? `${id}-by` : undefined} aria-busy={pressed !== null || undefined} title={by ?? t('specs.workItems.lines.tick')} className="item-tick" onClick={press} data-item-tick="">
          {isTicked ? <CircleCheck aria-hidden="true" /> : <Circle aria-hidden="true" />}
        </button>
      ) : (
        <span className="item-tick" title={by ?? undefined}>{isTicked ? <CircleCheck aria-hidden="true" /> : <Circle aria-hidden="true" />}{isTicked && <span className="sr-only">{t('specs.workItems.lines.ticked')}</span>}</span>
      )}
      {by && <span id={`${id}-by`} hidden>{by}</span>}
      <div className="item-line-text">
        <div id={`${id}-text`} className="flex min-w-0 gap-2">
          {line.criterion !== null && <span className="item-criterion-id">{line.criterion}</span>}
          <div className="min-w-0 flex-1 wrap-anywhere">{line.text === null ? <span className="text-secondary">{t('specs.workItems.page.criterionGone')}</span> : <CommentMarkdown body={line.text} mentionLabel={(name) => name} />}</div>
        </div>
        {also.length > 0 && <span className="block text-caption text-secondary" data-item-criterion-also="">{t('specs.workItems.page.criterionAlsoOn', { items: also.join(', ') })}</span>}
        {passed && (
          <span className="item-line-passed" data-item-passed="">
            {passed}
            {press && !isHeld && <button type="button" className="item-link" onClick={press} aria-describedby={`${id}-text`}>{t('specs.workItems.lines.tickNow')}</button>}
          </span>
        )}
        {tried && (
          <span className={tried.holds ? 'item-line-passed' : 'item-line-wrong'} data-item-tried={found.tried!.result}>
            {tried.words}
            <ShellLink href={cloudRunPath(orgSlug, projectKey, itemKey, found.tried!.runId)} className="item-link" aria-describedby={`${id}-text`}>{t('specs.workItems.lines.triedSee')}</ShellLink>
            {press && !isHeld && tried.offersTick && <button type="button" className="item-link" onClick={press} aria-describedby={`${id}-text`}>{t('specs.workItems.lines.tickNow')}</button>}
          </span>
        )}
      </div>
      {(chip || state?.status === 'loading') && (
        // One button from the start: pressed while the tests are read, it opens them when they are there
        <button
          type="button"
          className="item-chip"
          {...(chip ? { 'data-tone': chip.tone, 'data-line-tests': found.state } : { 'data-waiting': '', 'aria-busy': true, title: t('specs.workItems.lines.reading') })}
          aria-expanded={isOpen}
          aria-controls={`${id}-tests`}
          aria-describedby={`${id}-text`}
          onClick={() => {
            setOpen(!isOpen)
            setProblem(null)
          }}
        >
          {chip ? chip.words : <span className="sr-only">{t('specs.workItems.lines.reading')}</span>}
        </button>
      )}
      {found && isOpen && <TestsOfLine id={`${id}-tests`} line={line} found={found} state={state!} tests={tests} problem={problem} onProblem={setProblem} {...{ now, locale, orgSlug, projectKey }} />}
    </li>
  )
}

function TestsOfLine({ id, line, found, state, tests, problem, onProblem, now, locale, orgSlug, projectKey }: Pick<ItemLinesProps, 'tests' | 'now' | 'locale' | 'orgSlug' | 'projectKey'> & { id: string; line: ItemLine; found: LineTests; state: LineTestsState; problem: TestsProblem | null; onProblem(problem: TestsProblem | null): void }) {
  const { t } = useTranslation()
  const [isLinking, setLinking] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const { mayWrite } = state
  const mayLink = mayWrite && line.text !== null
  const change = async (testId: string, asked: Parameters<LineTestsState['change']>[1]) => {
    if (busy) return false
    setBusy(testId)
    const wrong = await state.change(line, asked)
    onProblem(wrong)
    setBusy(null)
    return wrong === null
  }
  const total = found.counts.active + found.counts.drafts
  return (
    <div id={id} className="item-line-tests" role="group" aria-label={t('specs.workItems.lines.testsOf', { line: line.text ?? line.criterion })} data-line-tests-open="">
      {found.tests.length > 0 ? (
        <ul>
          {found.tests.map((test) => (
            <TestRow key={test.id} test={test} isHidden={!state.runs} {...{ now, locale, orgSlug, projectKey }}>
              {mayLink && test.changed && <button type="button" className="item-link" disabled={busy !== null} aria-label={t('specs.workItems.lines.stillFitsLabel', { key: test.key })} onClick={() => void change(test.id, { add: [test.id] })} data-line-test-fits="">{t('specs.workItems.lines.stillFits')}</button>}
              {mayLink && <button type="button" className="item-link" disabled={busy !== null} aria-label={t('specs.workItems.lines.takeOffLabel', { key: test.key })} onClick={() => void change(test.id, { remove: [test.id] })} data-line-test-off="">{t('specs.workItems.lines.takeOff')}</button>}
            </TestRow>
          ))}
        </ul>
      ) : <p className="text-secondary">{t(line.text === null ? 'specs.workItems.lines.gone' : found.tried ? 'specs.workItems.lines.noTestTried' : 'specs.workItems.lines.noTest')}</p>}
      {found.tried && <p data-line-tried-seen="">{t('specs.workItems.lines.triedSaid')} <span dir="auto">{found.tried.sentence}</span></p>}
      {total > found.tests.length && <p className="text-secondary">{t('specs.workItems.fields.more', { count: total - found.tests.length })}</p>}
      {!state.runs && found.tests.length > 0 && <p className="text-secondary" data-line-tests-hidden="">{t('specs.workItems.lines.hidden')}</p>}
      {problem && <p role="alert" className="text-destructive">{t(problem.key, problem.values)}</p>}
      {mayLink && (isLinking ? (
        <LinkTest find={tests.find} linked={new Set(found.tests.map((test) => test.id))} busy={busy} onPick={(test) => change(test.id, { add: [test.id] })} onClose={() => {
          setLinking(false)
          focusSoon(() => document.getElementById(id)?.querySelector<HTMLElement>('[data-line-link]'))
        }} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton className="h-8 !px-2.5 text-label-sm" onClick={() => setLinking(true)} data-line-link="">{t('specs.workItems.lines.link')}</SecondaryButton>
          {tests.onDraft && found.state === 'none' && <SecondaryButton className="h-8 gap-1.5 !px-2.5 text-label-sm" onClick={(event) => tests.onDraft!([found], event.currentTarget)} data-line-draft=""><Sparkles aria-hidden="true" className="size-4 text-accent" />{t('specs.workItems.lines.draft')}</SecondaryButton>}
        </div>
      ))}
    </div>
  )
}

/** One test of a line: what it is, how it went last, when, where, and the way to its evidence. */
function TestRow({ test, isHidden, now, locale, orgSlug, projectKey, children }: Pick<ItemLinesProps, 'now' | 'locale' | 'orgSlug' | 'projectKey'> & { test: LineTest; isHidden: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  const { last } = test
  const number = Number(test.key.slice(3))
  return (
    <li data-line-test={test.key}>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {test.status === 'draft' ? <CaseStatusBadge status="draft" /> : !isHidden && <ResultBadge result={last?.result ?? 'untested'} />}
        <ShellLink href={testCasePath(orgSlug, projectKey, number)} className="min-w-0 underline-offset-2 hover:underline focus-visible:underline"><span className="text-secondary">{test.key}</span> <span className="wrap-anywhere" {...nameProps(test.title, 300)} /></ShellLink>
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-secondary">
        {last?.finishedAt && <time dateTime={last.finishedAt} title={formatDateTime(last.finishedAt, { locale })}>{relativeTime(last.finishedAt, now, locale) ?? ''}</time>}
        {last && <span className="wrap-anywhere" title={last.runName} data-line-test-where="">{last.environment || last.runName}</span>}
        {last && <ShellLink href={testRunPath(orgSlug, projectKey, last.runId, runPageSearch(NO_EXECUTION_FILTERS, last.executionId))} className="item-link" data-line-test-evidence={last.evidence}>{last.evidence > 0 ? t('specs.workItems.lines.evidence', { count: last.evidence }) : t('specs.workItems.lines.result')}</ShellLink>}
        {test.changed && <span className="text-info" data-line-test-changed="">{t('specs.workItems.lines.changed')}</span>}
        {children}
      </span>
    </li>
  )
}

const SETTLE_MS = 300

/** Links a test that is there already: a word of its title, or its key, and one press. */
export function LinkTest({ find, linked, busy, onPick, onClose }: { find: LinesTests['find']; linked: ReadonlySet<string>; busy: string | null; onPick(test: TestCaseSummary): Promise<boolean>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const [list, setList] = useState<{ status: 'loading' | 'ready' | 'error'; items: readonly TestCaseSummary[]; isMore: boolean }>({ status: 'loading', items: [], isMore: false })
  useEffect(() => {
    const stop = new AbortController()
    const timer = setTimeout(() => {
      find(words.trim(), stop.signal).then(
        (found) => !stop.signal.aborted && setList({ status: 'ready', ...found }),
        () => !stop.signal.aborted && setList({ status: 'error', items: [], isMore: false }),
      )
    }, words ? SETTLE_MS : 0)
    return () => {
      stop.abort()
      clearTimeout(timer)
    }
  }, [find, words])
  const items = list.items.filter((test) => !linked.has(test.id) && test.status !== 'deprecated')
  const input = useRef<HTMLInputElement>(null)
  /** The one that is pressed leaves the list: the focus is kept in the field, where the next word can be written. */
  const pick = (test: TestCaseSummary) => {
    input.current?.focus()
    void onPick(test)
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5" onKeyDown={(event) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      onClose()
    }} data-line-linking="">
      <label htmlFor={id} className="sr-only">{t('specs.workItems.lines.find')}</label>
      <input ref={input} id={id} type="search" autoFocus className={FIELD} value={words} placeholder={t('specs.workItems.lines.find')} onChange={(event) => setWords(event.target.value)} />
      <p role="status" className="text-secondary empty:hidden">{list.status === 'loading' ? t('specs.workItems.lines.reading') : list.status === 'error' ? t('specs.workItems.lines.unread') : items.length === 0 ? t(list.isMore ? 'specs.sources.add.nothingYet' : 'specs.workItems.lines.noneFound') : list.isMore ? t(FOUND_MORE, { count: items.length }) : ''}</p>
      {items.length > 0 && (
        // A press keeps the focus in the field, also the second one of a double press
        <ul className="item-line-found" onMouseDown={(event) => event.preventDefault()}>
          {items.map((test) => (
            <li key={test.id}>
              <button type="button" aria-disabled={busy !== null || undefined} aria-busy={busy === test.id || undefined} onClick={() => pick(test)} data-line-link-test={test.key}>
                <span className="text-secondary">{test.key}</span> <span className="min-w-0 flex-1 wrap-anywhere">{test.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <SecondaryButton className="h-8 w-fit !px-2.5 text-label-sm" onClick={onClose}>{t('specs.workItems.lines.close')}</SecondaryButton>
    </div>
  )
}

/**
 * **Draft tests for the rest**: the agent suggests one for each line that has none, and a person decides. Its place is there while the tests are
 * read, and stays when every line has one: what stands below, such as Run in cloud, would else move away from under a press.
 */
export function DraftTheRest({ tests }: { tests: LinesTests }) {
  const { t } = useTranslation()
  const { state, onDraft } = tests
  const hadPlace = useRef(false)
  hadPlace.current ||= state?.status === 'loading' && onDraft !== null
  const rest = state?.status === 'ready' && state.mayWrite && onDraft ? linesToDraft(state.all) : []
  const words = <><Sparkles aria-hidden="true" className="size-3.5 text-accent" />{t('specs.workItems.lines.draftRest')}</>
  if (rest.length === 0) return hadPlace.current && state ? <span aria-hidden="true" className={`${DRAFT_REST} invisible`} data-item-draft-place="">{words}</span> : null
  return (
    <button type="button" className={DRAFT_REST} onClick={(event) => onDraft!(rest, event.currentTarget)} title={t('specs.workItems.lines.draftRestAbout', { count: rest.length })} data-item-draft-tests={rest.length}>
      {words}
    </button>
  )
}
const DRAFT_REST = 'item-link ms-auto inline-flex w-fit items-center gap-1'
