/** One step of a try (STU-10): what it got and gave, which rule decided, what was looked up and done, what it cost, and whom it asks. */
import { memo, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Brain, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleSlash, Hourglass, LoaderCircle, Pin, Redo2, type LucideIcon } from 'lucide-react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { STEP_KINDS, type ObjectData, type StepKind } from '@nexgile/agent-spec/schema'
import type { TryMemory, TryProposed, TryStep, TryTool } from '@nexgile/agent-spec/studio-link'
import type { StudioTryStart } from '@nexgile/platform-client'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import { iconOf } from '@nexgile/agent-picture/page'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { KIND_WORDS } from '../canvas/facts'
import { FOCUS, LINK } from '../changes/parts'
import { dollars } from '../runtimes/runtime-words'
import { isSending, useFileDesk, useIsNotHere, useKeptFiles } from '../given/kept-files'
import { withNames } from '../given/given'
import { OFF } from '../not-now'
import { ruleWords } from '../row-words'
import { SUMMARY } from '../tests/parts'
import { keepUnsent, unsentOf } from '../unsent'
import { Ask } from './Asks'
import { CodeRuns } from './CodeRuns'
import { ComputerBox, computerLine } from './Computer'
import { WorkbenchBox, workbenchLine } from './Workbench'
import { FitOfStep } from './FitOfStep'
import { isAboutWork } from '../sentences/words'
import { Held } from './Held'
import { draftOf, isKeptInput, isToKeep, readInput, type FilesHere, type InputDraft, type ReadInput } from './input'
import { InputForm } from './InputForm'
import { ListsOfStep } from './ListsOfStep'
import { Refused, Shown } from './parts'
import { PlanBox, planLine } from './Plan'
import { Answers, hasScores, ScoredOutput, scoreLine } from './Scores'
import { fieldsOfStep, isOfInterest, needsSomebody, tookMs, wordsOfRule, wordsOfTool, type StepName } from './steps'
import type { SaidToTry } from './seen'
import { PinHere } from './Pins'
import { useSaying, type Say } from './use-saying'
import { asksTables, TableOfTool, tableIn } from './TableOfTool'
import { lineOf, memoryWhy, modelWords, proposedWhy, ranWords, STEP_STATES, stepTitle, TOOL_STATES, tookWords } from './words'
import { WrittenFiles } from './WrittenFiles'

const ICONS: Readonly<Record<TryStep['state'], LucideIcon>> = { running: LoaderCircle, waiting: Hourglass, done: CircleCheck, failed: CircleAlert, skipped: CircleSlash, canceled: CircleSlash, taken_over: Redo2, pinned: Pin }

export interface StepCardProps {
  tryId: string
  step: TryStep
  name: StepName
  model: PackageModel
  /** The time of the last look: how long a step runs already. */
  now: number
  said: readonly SaidToTry[]
  onSay: Say | null
  /** Starts another try at this step. Null where nobody can. */
  againHref: string | null
  /** What was tried. Null while the try runs: then nothing of it can be pinned. */
  start: StudioTryStart | null
  /** Where the runs of the try are in the Console of its Runtime. Null: Studio does not know it. */
  runsAt: string | null
  onMove(): void
}

/** How a tool and a look into the memory are shown: as a box on the page of a case, and as a quiet line below an answer. */
export interface Look { all: string; head: string }
const BOX: Look = { all: 'rounded-md bg-sunken px-2 py-1.5', head: SUMMARY }
export const QUIET: Look = {
  all: 'group min-w-0',
  head: `flex w-fit max-w-full min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm text-label-sm text-secondary hover:text-foreground [&::-webkit-details-marker]:hidden ${FOCUS}`,
}
/** What opens a quiet line. A box has its own sign, behind its words. */
export const Opens = ({ look }: { look: Look }) => (look === QUIET ? <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 group-open:rotate-90 rtl:rotate-180 rtl:group-open:rotate-90" /> : null)

const kindWord = (t: TFunction, kind: string): string => ((STEP_KINDS as readonly string[]).includes(kind) ? t(KIND_WORDS[kind as StepKind]) : kind)

/** What a closed step says in one line: why it failed, what a rule decided, what was done, or what came out. */
function lineOfStep(t: TFunction, { step, name, model }: Pick<StepCardProps, 'step' | 'name' | 'model'>): string | null {
  if (step.problem) return step.problem.message
  const rule = step.kind === 'rule' ? step.rules.at(-1) : undefined
  if (rule) return lineOf(t, rule.output, wordsOfRule(model, rule.rule).output)
  if (step.plan) return planLine(t, step.plan)
  if (step.computer) return computerLine(t, step.computer)
  if (step.workbench) return workbenchLine(t, step.workbench)
  const scored = step.state === 'skipped' ? null : scoreLine(t, step, name.step)
  if (scored !== null) return scored
  return step.output && step.state !== 'skipped' ? lineOf(t, 'value' in step.output ? { value: withNames(step.output.value, step.files) } : step.output, fieldsOfStep(model, name).output) : null
}

export const StepCard = memo(function StepCard({ tryId, step, name, model, now, said, onSay, againHref, start, runsAt, onMove }: StepCardProps) {
  const { t } = useTranslation()
  const id = useId()
  /** Null: the person has not said, and the page opens what is of interest. */
  const [chosen, setChosen] = useState<boolean | null>(null)
  const isShown = needsSomebody(step) || (chosen ?? isOfInterest(step))
  const Icon = iconOf((STEP_KINDS as readonly string[]).includes(step.kind) ? (step.kind as StepKind) : null)
  const State = ICONS[step.state]
  const took = step.state === 'skipped' ? null : tookMs(step, now)
  const title = stepTitle(t, name)
  const line = isShown ? null : lineOfStep(t, { step, name, model })
  const Arrow = isShown ? ChevronDown : ChevronRight
  const written = filesBeside(step)
  return (
    <li className="min-w-0" style={{ marginInlineStart: `${Math.min(name.depth, 4) * 0.75}rem` }} data-try-step={step.key} data-step-state={step.state}>
      <div className={`flex min-w-0 flex-col rounded-md border ${step.state === 'failed' ? 'border-destructive/40' : 'border-border'}`}>
        <h3 className="min-w-0">
          <button type="button" aria-expanded={isShown} aria-controls={isShown ? id : undefined} onClick={() => setChosen(!isShown)} className={`flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-start hover:bg-fill-hover ${FOCUS}`}>
            <Arrow aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary rtl:-scale-x-100" />
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span dir="auto" className="font-medium wrap-anywhere">{title}</span>
              <span className="flex flex-wrap items-center gap-x-2 text-label-sm text-secondary">
                <span className={`inline-flex items-center gap-1 ${step.state === 'failed' ? 'text-destructive' : step.state === 'done' ? 'text-[color:var(--success-text)]' : ''}`}>
                  <State aria-hidden="true" className={`size-3.5 ${step.state === 'running' ? 'animate-spin motion-reduce:animate-none' : ''}`} />{t(STEP_STATES[step.state])}
                </span>
                <span>{kindWord(t, step.kind)}</span>
                {took !== null && <span data-step-time="">{tookWords(t, took)}</span>}
                {Number(step.costUsd) > 0 && <span data-step-cost="">{dollars(step.costUsd)}</span>}
                {step.sentences && step.sentences.claims > 0 && <span data-step-held="">{t(isAboutWork(step.sentences) ? 'studio.sentences.work.share' : 'studio.sentences.done', { held: formatNumber(step.sentences.held), claims: formatNumber(step.sentences.claims) })}</span>}
                {written !== undefined && written.length > 0 && <span data-step-files="">{t('studio.try.step.written.count', { count: written.length })}</span>}
              </span>
              {line && <span dir="auto" className="truncate text-label-sm font-normal text-secondary" data-step-line="">{line}</span>}
            </span>
          </button>
        </h3>
        {isShown && <Details {...{ tryId, step, name, model, said, onSay, againHref, start, runsAt, onMove, id }} />}
      </div>
    </li>
  )
})

/** What an agent wrote on its computer or its workbench stands there already. */
const filesBeside = ({ written, computer, workbench }: TryStep): TryStep['written'] => (computer || workbench ? undefined : written)

function Details({ tryId, step, name, model, said, onSay, againHref, start, runsAt, onMove, id }: Omit<StepCardProps, 'now'> & { id: string }) {
  const { t } = useTranslation()
  const fields = fieldsOfStep(model, name)
  const isOne = step.kind === 'read' || step.kind === 'action'
  // Of a step that is one read or one action, the step itself says what went in and came out
  const tools = step.tools.filter((tool) => !isOne || tool.problem !== null || tool.state === 'asked' || asksTables(model, tool))
  const [open, over] = [step.asks.filter(({ state }) => state === 'open'), step.asks.filter(({ state }) => state !== 'open')]
  // an approval says what the action would get
  const isInputInAsk = step.kind === 'action' && step.asks.some(({ about }) => about.kind === 'approval')
  const memory = step.memory ?? []
  const answers = step.answers ?? []
  const nothing = !step.problem && step.input === null && step.output === null && step.tools.length + step.models.length + step.rules.length + step.asks.length + memory.length + answers.length === 0 && !step.proposed && !step.fit && step.waits === null
  return (
    <div id={id} className="flex min-w-0 flex-col gap-3 border-t border-border p-3" data-step-details="">
      {step.state === 'taken_over' && <p className="text-secondary">{t('studio.try.step.takenOverAbout')}</p>}
      {step.state === 'pinned' && <p className="text-secondary" data-step-pinned="">{t('studio.try.step.pinnedAbout')}</p>}
      {step.problem && <p dir="auto" className="text-destructive wrap-anywhere" data-step-problem={step.problem.code}>{step.problem.message}</p>}
      {open.map((ask) => <Ask key={ask.id} ask={ask} model={model} step={name.step} said={said} onSay={onSay} isAtComputer={step.computer !== undefined} />)}
      {step.waits && <Wait unsent={`try.event.${tryId}.${step.key}`} step={step} waits={step.waits} said={said} onSay={onSay} />}
      {!isInputInAsk && <Shown label={t('studio.try.step.input')} value={step.input} fields={fields.input} name="input" files={step.files} />}
      {step.fit && <FitOfStep fit={step.fit} />}
      {step.rules.map((rule, index) => {
        const words = wordsOfRule(model, rule.rule)
        return (
          <div key={index} className="flex min-w-0 flex-col gap-1" data-step-rule={rule.rule}>
            <p dir="auto" className="font-medium wrap-anywhere">{ruleWords(t, words.title, rule, words.titleOfVariant)}</p>
            {step.kind !== 'rule' && <p dir="auto" className="text-secondary wrap-anywhere">{lineOf(t, rule.output, words.output)}</p>}
          </div>
        )
      })}
      {tools.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1.5" aria-label={t('studio.try.step.tools')}>
          {tools.map((tool) => <Tool key={tool.key} tool={tool} model={model} files={step.files} pin={start && <PinHere tryId={tryId} start={start} step={step} tool={tool} model={model} />} />)}
        </ul>
      )}
      {memory.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <ul role="list" className="flex min-w-0 flex-col gap-1.5" aria-label={t('studio.try.step.memory.label')}>
            {memory.map((used, index) => <Memory key={index} used={used} />)}
          </ul>
          <p className="text-label-sm text-secondary">{t('studio.try.step.memory.ownOfTry')}</p>
        </div>
      )}
      {step.models.length > 0 && <p className="text-secondary" data-step-models={step.models.length}>{modelWords(t, step.models)}{step.models.some(({ failure }) => failure !== null) && ` ${t('studio.try.step.modelFailures', { count: step.models.filter(({ failure }) => failure !== null).length })}`}</p>}
      {step.lists && <ListsOfStep lists={step.lists} model={model} />}
      <CodeRuns runs={step.code ?? []} />
      <PlanBox step={step} />
      <ComputerBox step={step} title={t('studio.canvas.kind.computer')} />
      <WorkbenchBox step={step} title={t('studio.workbench.title')} />
      <Answers answers={answers} fields={fields.output} />
      {hasScores(step)
        ? <ScoredOutput step={step} inPackage={name.step} fields={fields.output} />
        : <Shown label={t('studio.try.step.output')} value={step.output} fields={fields.output} name="output" files={step.files} />}
      <WrittenFiles files={filesBeside(step)} runsAt={runsAt} />
      {step.sentences && <Held sentences={step.sentences} />}
      {step.proposed && <Proposed found={step.proposed} />}
      {over.map((ask) => <Ask key={ask.id} ask={ask} model={model} step={name.step} said={said} onSay={null} />)}
      {step.leftOut > 0 && <p className="text-secondary" data-left-out={step.leftOut}>{t('studio.try.step.leftOut', { count: step.leftOut })}</p>}
      {nothing && <p className="text-secondary">{t('studio.try.step.nothing')}</p>}
      {start && <PinHere tryId={tryId} start={start} step={step} model={model} />}
      {againHref && <p><ShellLink href={againHref} onClick={onMove} className={LINK} data-again-from={step.key}>{t('studio.try.step.againFrom')}</ShellLink></p>}
    </div>
  )
}

/** `hasTable`: the page shows the lines of this read above. */
export function Tool({ tool, model, files, pin, look = BOX, hasTable = false }: { tool: TryTool; model: PackageModel; files: TryStep['files']; pin?: ReactNode; look?: Look; hasTable?: boolean }) {
  const { t } = useTranslation()
  const words = wordsOfTool(model, tool)
  const table = tableIn(model, tool)
  const Icon = iconOf(tool.kind)
  const isBad = tool.state === 'refused' || tool.state === 'failed' || tool.state === 'unknown'
  return (
    <li className="min-w-0" data-try-tool={tool.id} data-tool-state={tool.state} data-tool-pinned={tool.pinned && ''}>
      <details open={isBad || undefined} className={look.all}>
        <summary className={look.head}>
          <Opens look={look} />
          <span className="min-w-0 grow text-start">
            <Icon aria-hidden="true" className="me-1 inline size-3.5 text-secondary" />
            <span dir="auto" className="wrap-anywhere">{words.title}</span>
            <span className={`font-normal ${isBad ? 'text-destructive' : 'text-secondary'}`}> · {tool.pinned ? t('studio.try.tool.pinned') : tool.ms === undefined ? t(TOOL_STATES[tool.state]) : isBad ? `${t(TOOL_STATES[tool.state])} · ${ranWords(t, tool.ms)}` : ranWords(t, tool.ms)}</span>
          </span>
        </summary>
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          {tool.problem && <p dir="auto" className="text-destructive wrap-anywhere">{tool.problem.message}</p>}
          <Shown label={t('studio.try.step.input')} value={tool.input} fields={words.input} name="tool-input" files={files} />
          {table && !hasTable && <TableOfTool tool={tool} answer={table} model={model} />}
          {!table && <Shown label={t('studio.try.step.output')} value={tool.output} fields={words.output} name="tool-output" files={files} />}
          {pin}
        </div>
      </details>
    </li>
  )
}

/** What an agent looked for in its memory, or kept in it. */
export function Memory({ used, look = BOX }: { used: TryMemory; look?: Look }) {
  const { t } = useTranslation()
  const isRefused = used.refused !== null && used.refused !== 'known'
  const title = used.does === 'recall'
    ? used.entries.length > 0 ? t('studio.try.step.memory.recalled', { count: used.entries.length }) : t('studio.try.step.memory.recalledNothing')
    : used.refused === null ? t('studio.try.step.memory.kept') : used.refused === 'known' ? t('studio.try.step.memory.known') : t('studio.try.step.memory.refused')
  return (
    <li className="min-w-0" data-try-memory={used.does} data-memory-refused={used.refused ?? undefined}>
      <details open={isRefused || undefined} className={look.all}>
        <summary className={look.head}>
          <Opens look={look} />
          <span className="min-w-0 grow text-start wrap-anywhere"><Brain aria-hidden="true" className="me-1 inline size-3.5 text-secondary" />{title}</span>
        </summary>
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          {isRefused && <p className="wrap-anywhere">{memoryWhy(t, used.refused!)}</p>}
          <Shown label={t('studio.try.step.input')} value={used.input} fields={[]} name="memory-input" />
          {used.does === 'recall' && used.entries.length > 0 && <Shown label={t('studio.try.step.output')} value={used.output} fields={[]} name="memory-output" />}
        </div>
      </details>
    </li>
  )
}

/** What a model found in the case that is worth keeping. Real work would ask a person, or keep it. */
function Proposed({ found: { without, facts } }: { found: TryProposed }) {
  const { t } = useTranslation()
  if (facts.length === 0) return <p className="text-secondary wrap-anywhere" data-try-proposed="0">{without === null ? t('studio.try.step.proposed.nothing') : t('studio.try.step.proposed.without', { why: proposedWhy(t, without) })}</p>
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-try-proposed={facts.length}>
      <ul role="list" className="flex min-w-0 flex-col gap-1.5" aria-label={t('studio.try.step.proposed.label')}>
        {facts.map(({ kind, text, sentence, as, why }, index) => (
          <li key={index} className="flex min-w-0 flex-col gap-0.5 rounded-md bg-sunken px-2 py-1.5" data-proposed-as={as} data-proposed-why={why ?? undefined}>
            <p dir="auto" className="wrap-anywhere"><Brain aria-hidden="true" className="me-1 inline size-3.5 text-secondary" />{as === 'left_out' ? t('studio.try.step.proposed.leftOut', { text }) : t('studio.try.step.proposed.fact', { text })}</p>
            {why !== null && <p className="wrap-anywhere">{proposedWhy(t, why)}</p>}
            {sentence !== '' && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t(why === 'no_sentence' ? 'studio.try.step.proposed.quote' : 'studio.try.step.proposed.sentence', { kind, sentence })}</p>}
          </li>
        ))}
      </ul>
      <p className="text-label-sm text-secondary">{t('studio.try.step.proposed.ofTry')}</p>
    </div>
  )
}

const NOTHING: ObjectData = { type: 'object', properties: {} }

/** A wait of two days is over with one press. An event that nobody sends is told by the person, with what it brings. */
function Wait({ unsent, step, waits, said, onSay }: { /** Where what the event brings stays until it was sent. */ unsent: string; step: TryStep; waits: NonNullable<TryStep['waits']>; said: readonly SaidToTry[]; onSay: Say | null }) {
  const { t } = useTranslation()
  const mine = said.filter(({ what }) => what.do === 'go_on' && what.step === step.key)
  const saying = useSaying(onSay ?? (() => Promise.reject(new Error('Nobody may answer.'))), mine)
  const isWaiting = saying.isWaiting || (saying.last !== null && saying.last.problem === null)
  const schema = waits.for === 'event' ? ({ ...NOTHING, ...waits.brings } as ObjectData) : NOTHING
  const fields = fieldPlaces(schema)
  const [draft, setDraft] = useState<InputDraft>(() => unsentOf(unsent, isKeptInput) ?? draftOf(schema, fields, undefined, ''))
  const [read, setRead] = useState<ReadInput | null>(null)
  const desk = useFileDesk()
  const isNotHere = useIsNotHere()
  const kept = useKeptFiles(desk && waits.for === 'event' ? desk.kept : null)
  const here: FilesHere = desk ? { kept: kept.files } : isNotHere ? 'texts' : null
  const [isTooEarly, setTooEarly] = useState(false)
  const goOn = () => {
    if (isWaiting) return
    if (isSending(kept)) return setTooEarly(true)
    if (waits.for === 'time') return void saying.say({ do: 'go_on', step: step.key })
    const given = readInput(schema, fields, draft, here)
    setRead(given)
    if (given.ok) void saying.say({ do: 'go_on', step: step.key, brings: given.input as Record<string, unknown>, ...(given.files.length > 0 && { files: given.files }) }).then((isSent) => { if (isSent) keepUnsent(unsent, null) })
  }
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); goOn() }} className="flex min-w-0 flex-col gap-3 rounded-md border border-accent bg-fill-selected p-3" data-try-wait={waits.for}>
      <p dir="auto" className="wrap-anywhere">{waits.for === 'time' ? t('studio.try.wait.time') : t('studio.try.wait.event', { event: waits.event })}</p>
      {onSay && (
        <>
          {waits.for === 'event' && fields.length > 0 && <InputForm schema={schema} fields={fields} draft={draft} onChange={(next) => { setDraft(next); keepUnsent(unsent, isToKeep(next) ? next : null); setRead(null) }} read={read} disabled={isWaiting} here={here} />}
          <p role="status" data-press-result="" className="text-secondary empty:sr-only">{isTooEarly && isSending(kept) && t('studio.files.waits')}</p>
          <SecondaryButton type="submit" aria-disabled={isWaiting || undefined} className={`w-fit ${OFF}`} data-go-on="">{t('studio.try.wait.goOn')}</SecondaryButton>
          <p role="status" data-press-result="" className="text-secondary empty:sr-only">{isWaiting && t('studio.try.ask.sent')}</p>
          {!isWaiting && saying.last?.problem != null && <p role="alert" dir="auto" className="text-destructive wrap-anywhere" data-said-problem="">{saying.last.problem}</p>}
          <Refused error={saying.error} />
        </>
      )}
    </form>
  )
}
