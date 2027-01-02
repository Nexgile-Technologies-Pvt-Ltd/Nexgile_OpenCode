/** Turns judging on for an agent, changes it, and turns it off. It is a setting of the area, so each change has a reason, stands in the list of changes, and may need a second administrator. */
import { type ReactNode, useId, useRef, useState } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import type { Answer } from '../../api/client.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { type SettingButtonProps, useSending } from '../../settings/pages/SettingButtons.tsx'
import type { Setting } from '../../settings/words.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Texts } from '../../i18n/index.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Choices as ChoicesOf, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import {
  CALLS_LOOKED_AT, type Choices, type DraftField, draftOf, type Expected, expectedOf, firstDraft, type FormPart, type JudgeChoice, judgesIn, KIND_OF, type KindDraft, moneyOf, MORE_PARTS, newName, offerOf, type PartDraft, partsFor, priceOf, type Problems, type QualityDraft, type QualityValue, RUNS_OF_PRICE, valueOf, withJudges, withoutJudge, withPart,
} from '../form.ts'
import { nounsOf } from '../kinds.ts'
import { HIGHEST, LOWEST } from '../results.ts'
import { type AgentScore, type JudgeOfEntry, keyOf, type OwnValues, type ScaleOfJudge, type UpTo, whyText } from '../words.ts'
import { OwnValuesFields } from './OwnValuesFields.tsx'
import { SeverityFields } from './SeverityFields.tsx'

export const settingOf = (id: string): string => `quality.${id}`

export interface EntrySettings extends Omit<SettingButtonProps, 'setting'> {
  settings: readonly Setting[]
}
type KnownChoices = Shown<Answer<'quality.choices'>>

interface DraftProps {
  draft: QualityDraft
  problems: Problems
  choices: KnownChoices
  /** Of a new entry: the agents that have one, `package/agent`. */
  judged?: readonly string[]
  /** Of an entry that is there: the judges it has, also one that nobody can choose any more. */
  has?: HasJudges
  isTwo: boolean
  change(draft: QualityDraft): void
}
type HasJudges = Partial<Record<FormPart['id'], readonly JudgeOfEntry[]>>

function DraftFields({ draft, problems, choices, judged, has = {}, isTwo, change }: DraftProps) {
  const { t, language } = useTexts()
  const errorOf = (field: DraftField): string | null => (problems[field] ? t(problems[field]) : null)
  const agents = choices.data?.agents.filter((one) => !judged?.includes(keyOf(one))) ?? []
  const agent = choices.data?.agents.find((one) => keyOf(one) === draft.agent)
  // of an agent that no release has any more stands there what was set
  const parts = partsFor(agent ?? { does: [] }, draft)
  const costs = agent && expectedOf(agent, draft, scalesOf(agent))
  const taking = Object.values(costs?.parts ?? {}).length
  return (
    <>
      <p className="text-label">{t('quality.rule.model')}</p>
      {judged && (
        <Field field="agent" label={t('quality.form.agent')} error={errorOf('agent')}>
          {(shared) => (
            // another agent has other judges and does other work
            <select {...shared} value={draft.agent} onChange={(event) => change({ ...draft, agent: event.target.value, isOff: false, judges: [], severities: {}, values: {}, more: {} })}>
              <option value="">{t(choices.data ? 'inbox.field.choose' : 'shell.loading')}</option>
              {agents.map((one) => (
                <option key={keyOf(one)} value={keyOf(one)}>
                  {t('quality.agent.of', { agent: visible(one.agentTitle), package: visible(one.packageTitle) })}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <KnownPart known={choices} isSecond>
        {judged && choices.data && agents.length === 0 && <Notice>{t(choices.data.agents.length === 0 ? 'quality.form.noAgents' : 'quality.form.allAgents')}</Notice>}
      </KnownPart>
      {(agent || !judged) && parts.length > 1 && (
        <ChoicesOf field="parts" label={t('quality.form.part.work')} error={errorOf('parts')}>
          {parts.map((part) => (
            <TurnPart
              key={part.id} part={part} isOn={part.id === 'first' ? !draft.isOff : draft.more?.[part.id] !== undefined}
              turn={(isOn) => change(part.id === 'first' ? { ...draft, isOff: !isOn } : withPart(draft, part.id, isOn, language, agent?.judges ?? []))}
            />
          ))}
        </ChoicesOf>
      )}
      {(agent || !judged) && parts.map((part) => (
        <PartFields
          key={part.id} part={part} isOnly={parts.length === 1} draft={draft} agent={agent} has={has[part.id] ?? []} errorOf={errorOf} expected={costs?.parts[part.id]}
          change={(one) => change(part.id === 'first' ? { ...draft, ...(one as PartDraft) } : { ...draft, more: { ...draft.more, [part.id]: one as KindDraft } })}
        />
      ))}
      <NumberField field="money" label={t('quality.form.money')} hint={t('quality.form.money.hint')} error={errorOf('money')} value={draft.money} change={(money) => change({ ...draft, money })} />
      {costs && taking > 1 && costs.all !== null && (
        <div data-expected="all" className="rounded-lg bg-sunken px-3 py-2 text-label">
          <p>{t('quality.form.expected.all', { amount: dollarsIn(language, costs.all.toFixed(6)) })}</p>
          <TooMuch cost={costs.all} money={draft.money} />
        </div>
      )}
      <ul className="space-y-1 text-label">
        <li>{t(judged ? 'quality.form.rule.new' : 'quality.form.rule')}</li>
        {isTwo && <li>{t('changes.rule.second')}</li>}
      </ul>
    </>
  )
}

function TooMuch({ cost, money }: { cost: number; money: string }) {
  const { t, language } = useTexts()
  const limit = moneyOf(money)
  return limit !== null && cost > limit ? <p className="font-medium">{t('quality.form.expected.allTooMuch', { money: dollarsIn(language, limit.toFixed(6)) })}</p> : null
}

interface NumberFieldProps {
  field: DraftField
  label: string
  hint?: string
  error: string | null
  value: string
  isWhole?: boolean
  change(text: string): void
}
const NumberField = ({ value, isWhole = false, change, ...rest }: NumberFieldProps) => (
  <Field {...rest}>{(shared) => <input {...shared} inputMode={isWhole ? 'numeric' : 'decimal'} autoComplete="off" maxLength={20} value={value} onChange={(event) => change(event.target.value)} />}</Field>
)

interface PartProps {
  part: FormPart
  /** The agent does nothing else, so there is nothing to choose. */
  isOnly: boolean
  draft: QualityDraft
  agent: Choices[number] | undefined
  has: readonly JudgeOfEntry[]
  expected: Expected | undefined
  errorOf(field: DraftField): string | null
  change(part: PartDraft | KindDraft): void
}

const worksOf = (texts: Pick<Texts, 't' | 'language'>, { kinds }: FormPart): string => (kinds.length > 1 ? texts.t('quality.form.part.first') : nounsOf(texts, kinds[0]!).works)
const nameOfPart = (texts: Pick<Texts, 't' | 'language'>, part: FormPart): string => (part.id === 'answers' && !part.isAlone ? texts.t('quality.form.part.answers') : texts.t('quality.form.part', { works: worksOf(texts, part) }))

function TurnPart({ part, isOn, turn }: { part: FormPart; isOn: boolean; turn(isOn: boolean): void }) {
  const texts = useTexts()
  const about = useId()
  const { id, isAlone } = part
  const says = id === 'first' || isAlone ? null : texts.t(`quality.form.part.about.${id}`)
  return (
    <label className="flex min-h-8 items-start gap-2 py-1.5 text-label pointer-coarse:min-h-11">
      <input type="checkbox" aria-describedby={says === null ? undefined : about} className="mt-1 size-4 shrink-0" checked={isOn} onChange={(event) => turn(event.target.checked)} />
      <span className="min-w-0">
        <span className="block font-medium wrap-anywhere">{nameOfPart(texts, part)}</span>
        {says !== null && (
          <span id={about} className="block text-secondary">
            {says}
          </span>
        )}
      </span>
    </label>
  )
}

/** One kind of work that is judged: by whom, how much of it, and what that costs. */
function PartFields({ part, isOnly, draft, agent, has, expected, errorOf, change }: PartProps) {
  const texts = useTexts()
  const { t } = texts
  const { id, kinds } = part
  const more = id === 'first' ? undefined : draft.more?.[id]
  const one: PartDraft | undefined = id === 'first' ? (draft.isOff ? undefined : draft) : more
  const works = worksOf(texts, part)
  const at = (field: keyof PartDraft | 'money' | 'quietMinutes'): DraftField => (id === 'first' ? (field as keyof PartDraft) : `${id}.${field}`)
  const number = (field: Exclude<keyof PartDraft, 'judges' | 'severities' | 'values'>, label: string, { hint, isWhole }: { hint?: string; isWhole?: boolean } = {}) => (
    <NumberField field={at(field)} label={label} hint={hint} isWhole={isWhole} error={errorOf(at(field))} value={one![field]} change={(text) => change({ ...one!, [field]: text })} />
  )
  const isCalls = id === 'calls'
  if (!one) return null
  const title = works.slice(0, 1).toLocaleUpperCase(texts.language) + works.slice(1)
  return (
    <div role="group" aria-label={title} data-part={id} className={isOnly ? undefined : 'rounded-lg border px-4 py-3'}>
      {!isOnly && <p aria-hidden className="mb-3 text-label-lg font-semibold">{title}</p>}
      <div className="space-y-4">
          {isCalls && (
            <Field field="calls.only" label={t('quality.form.only')} error={null}>
              {(shared) => (
                <select {...shared} value={more!.only} onChange={(event) => change({ ...more!, only: event.target.value as KindDraft['only'] })}>
                  {CALLS_LOOKED_AT.map((only) => (
                    <option key={only} value={only}>
                      {t(`quality.form.only.${only}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          <Judges field={at('judges')} works={works} draft={one} able={judgesIn(agent?.judges ?? [], { kinds })} others={id === 'first' ? (agent?.others ?? []) : []} has={has} error={errorOf(at('judges'))} isShort={!isOnly} change={change} />
          <div className="grid gap-4 sm:grid-cols-3">
            {number('percent', t(isCalls ? 'quality.form.percent.calls' : 'quality.form.percent'))}
            {number('atLeast', t(isCalls ? 'quality.form.atLeast.calls' : 'quality.form.atLeast'), { isWhole: true })}
            {number('atMost', t('quality.form.atMost'), { isWhole: true })}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {number('warnUnder', t('quality.form.warnUnder', { least: LOWEST, most: HIGHEST }), { hint: t('quality.form.warnUnder.hint') })}
            {more && <NumberField field={at('money')} label={t('quality.form.money.part')} hint={t('quality.form.money.part.hint')} error={errorOf(at('money'))} value={more.money} change={(money) => change({ ...more, money })} />}
            {more && id === 'talks' && (
              <NumberField field={at('quietMinutes')} label={t('quality.form.quietMinutes')} hint={t('quality.form.quietMinutes.hint')} isWhole error={errorOf(at('quietMinutes'))} value={more.quietMinutes} change={(quietMinutes) => change({ ...more, quietMinutes })} />
            )}
          </div>
          {expected && <ExpectedOf works={works} expected={expected} money={more?.money.trim() ? more.money : draft.money} isSome={isCalls && more!.only !== 'all'} />}
      </div>
    </div>
  )
}

interface JudgesProps {
  field: DraftField
  works: string
  draft: PartDraft
  able: readonly JudgeChoice[]
  others: Choices[number]['others']
  has: readonly JudgeOfEntry[]
  error: string | null
  /** Several kinds stand in the form: what only can help is folded together. */
  isShort: boolean
  change(draft: PartDraft): void
}

/** Those that can look at this work of the agent: the ones that fit it first, each with why, with what a hundred of them cost, and with how bad a finding is once it is taken. */
function Judges({ field, works, draft, able, others, has, error, isShort, change }: JudgesProps) {
  const texts = useTexts()
  const { t, language } = texts
  const box = useRef<HTMLDivElement>(null)
  const past = has.filter((one) => !able.some((other) => other.id === one.id))
  const { own, offered, possible, nothing } = offerOf({ judges: able, others }, draft.judges)
  const left = offered.filter(({ id }) => !draft.judges.includes(id))
  const price = priceOf(offered)
  // one of them is taken already: nobody has to look for it. What somebody opens or folds stays so
  const [wasOpen] = useState(() => possible.some(({ id }) => draft.judges.includes(id)))
  const row = (judge: Omit<RowProps, 'draft' | 'change'>) => <JudgeRow key={judge.id} {...judge} draft={draft} change={change} />
  const rows = (judges: readonly JudgeChoice[]) => judges.map(({ severity, ...one }) => row({ ...one, ofPackage: severity, ownValues: one.program?.values ?? null, says: <>{one.fits && <span className="block">{whyText(texts, one.fits)}</span>}<CostOf judge={one} works={works} /></>}))
  return (
    <ChoicesOf field={field} label={t('quality.form.judges')} error={error}>
      <div ref={box} tabIndex={-1} className="space-y-3">
        {able.length + past.length === 0 && <p className="text-label text-secondary">{t('quality.form.judges.none')}</p>}
        {past.length > 0 && <div>{past.map(({ id, title, scale, ofPackage, program }) => row({ id, title, about: null, scale, ofPackage, proposed: null, ownValues: program?.values ?? null, says: t('quality.form.judge.past')}))}</div>}
        {own.length > 0 && <Group title={t('quality.fit.own')}>{rows(own)}</Group>}
        {offered.length > 0 && (
          <Group title={t('quality.fit.offered')}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label text-secondary">
              {left.length > 0 ? (
                <Button
                  onClick={() => {
                    change(withJudges(draft, left))
                    // the button is gone then
                    box.current?.focus()
                  }}
                >
                  {t('quality.fit.take', { count: offered.length })}
                </Button>
              ) : <span>{t('quality.fit.taken')}</span>}
              <span>{price === null ? t('quality.fit.togetherUnknown') : price === 0 ? t('quality.fit.togetherNothing') : t('quality.fit.together', { amount: dollarsIn(language, price.toFixed(6)), works })}</span>
            </div>
            {rows(offered)}
          </Group>
        )}
        {possible.length > 0 && (isShort ? (
          <details data-possible open={wasOpen}>
            <summary className="inline-flex min-h-8 cursor-pointer items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">{t('quality.fit.possible.count', { count: possible.length })}</summary>
            {rows(possible)}
          </details>
        ) : <Group title={t('quality.fit.possible')}>{rows(possible)}</Group>)}
        {nothing.length > 0 && (
          <details data-not-offered className="text-label">
            <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('quality.fit.nothing', { count: nothing.length })}</summary>
            <ul className="mt-1 space-y-1.5">
              {nothing.map(({ id, title, fits }) => (
                <li key={id}>
                  <span className="block font-medium wrap-anywhere">{visible(title)}</span>
                  <span className="block text-secondary wrap-anywhere">{whyText(texts, fits)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </ChoicesOf>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className="font-medium">{title}</p>
      {children}
    </div>
  )
}

interface RowProps {
  id: string
  title: string
  about: string | null
  scale: ScaleOfJudge | null
  ofPackage: UpTo | null
  proposed: UpTo | null
  /** Of a program, its values as its file has them. */
  ownValues: OwnValues | null
  says: ReactNode
  draft: PartDraft
  change: JudgesProps['change']
}

function JudgeRow({ id: judge, title, about, scale, ofPackage, proposed, ownValues, says, draft, change }: RowProps) {
  const id = useId()
  const isOn = draft.judges.includes(judge)
  return (
    <div data-judge={judge}>
      <label className="flex min-h-8 items-start gap-2 py-1.5 text-label pointer-coarse:min-h-11">
        <input type="checkbox" aria-describedby={id} className="mt-1 size-4 shrink-0" checked={isOn} onChange={(event) => change(event.target.checked ? withJudges(draft, [{ id: judge, proposed }]) : withoutJudge(draft, judge))} />
        <span className="min-w-0">
          <span className="block font-medium wrap-anywhere">{visible(title)}</span>
          <span id={id} className="block text-secondary wrap-anywhere">
            {about !== null && <span className="block">{visible(about)}</span>}
            <span className="block">{says}</span>
          </span>
        </span>
      </label>
      {isOn && scale && (
        <div className="ps-6">
          {ownValues && (
            <OwnValuesFields
              title={title} file={ownValues} value={draft.values?.[judge]}
              onChange={(values) => {
                const { [judge]: _, ...rest } = draft.values ?? {}
                change({ ...draft, values: values ? { ...rest, [judge]: values } : rest })
              }}
            />
          )}
          <SeverityFields
            title={title} scale={scale} value={draft.severities[judge]} ofPackage={ofPackage} proposed={proposed}
            onChange={(upTo) => {
              const { [judge]: _, ...rest } = draft.severities
              change({ ...draft, severities: upTo ? { ...rest, [judge]: upTo } : rest })
            }}
          />
        </div>
      )}
    </div>
  )
}

function CostOf({ judge: { role, isMissing, whyNoBox, costUsd }, works }: { judge: Pick<JudgeChoice, 'role' | 'isMissing' | 'whyNoBox' | 'costUsd'>; works: string }) {
  const { t, language } = useTexts()
  if (whyNoBox !== null) return t(whyNoBox === 'not_allowed' ? 'quality.form.judge.notAllowed' : 'quality.form.judge.noBox')
  if (role === null) return t('quality.form.judge.program')
  if (isMissing) return t('quality.form.judge.noModel', { role: visible(role) })
  return costUsd === null ? t('quality.form.judge.noPrice') : t('quality.form.judge.cost', { amount: dollarsIn(language, (costUsd * RUNS_OF_PRICE).toFixed(6)), works })
}

/** What it is going to cost, from what the last seven days were like. As long as something is missing, nobody can say it and it is not there. */
function ExpectedOf({ works, expected: { runs, judged, costUsd, forMoney }, money, isSome }: { works: string; expected: Expected; money: string; isSome: boolean }) {
  const { t, language } = useTexts()
  const count = (number: number): string => number.toLocaleString(language, { maximumFractionDigits: number < 10 ? 1 : 0 })
  return (
    <div data-expected className="rounded-lg bg-sunken px-3 py-2 text-label">
      {runs === 0 ? (
        <p>{t('quality.form.expected.noRuns')}</p>
      ) : (
        <>
          <p>{costUsd === null ? t('quality.form.expected.noPrice', { runs: count(runs), works }) : t('quality.form.expected', { runs: count(runs), works, judged: count(judged), amount: dollarsIn(language, costUsd.toFixed(6)) })}</p>
          {isSome && <p>{t('quality.form.expected.some')}</p>}
          {costUsd !== null && forMoney < judged && <p className="font-medium">{t('quality.form.expected.tooLittle', { count: forMoney, money: dollarsIn(language, (moneyOf(money) ?? 0).toFixed(6)) })}</p>}
        </>
      )}
    </div>
  )
}

const scalesOf = (agent: Choices[number] | undefined): Map<string, ScaleOfJudge> => new Map(agent?.judges.map(({ id, scale }) => [id, scale]))
const programsOf = (agent: Choices[number] | undefined): Map<string, OwnValues> => new Map(agent?.judges.flatMap(({ id, program }) => (program ? [[id, program.values]] : [])))

/** The fields of a dialog, with what is wrong at them. */
function useDraft(first: () => QualityDraft, choices: KnownChoices) {
  const [draft, setDraft] = useState(first)
  const [problems, setProblems] = useState<Problems>({})
  const box = useRef<HTMLDivElement>(null)
  const read = () => {
    const agent = choices.data?.agents.find((one) => keyOf(one) === draft.agent)
    return valueOf(draft, scalesOf(agent), programsOf(agent))
  }
  return {
    draft, problems, box, setDraft, setProblems,
    /** False, and the first wrong field has the focus: nothing is sent. */
    isReady(): boolean {
      const now = read()
      const found = 'problems' in now ? now.problems : {}
      setProblems(found)
      const wrong = Object.keys(found)
      // in the order in which they stand there
      if (wrong.length > 0) {
        const field = [...(box.current?.querySelectorAll<HTMLElement>('[data-field]') ?? [])].find(({ dataset }) => wrong.includes(dataset.field!))
        const at = field?.querySelector<HTMLElement>('input[aria-invalid=true], select[aria-invalid=true]') ?? field?.querySelector<HTMLElement>('input, select')
        at?.closest('details')?.setAttribute('open', '')
        at?.focus()
      }
      return wrong.length === 0
    },
    value: (): QualityValue => (read() as { value: QualityValue }).value,
  }
}

export interface NewEntryProps extends EntrySettings {
  choices: KnownChoices
  judged: readonly string[]
  isTwo: boolean
}

export function NewEntry({ area, me, settings, proposals, at, refresh, choices, judged, isTwo }: NewEntryProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const form = useDraft(() => firstDraft(language), choices)
  const sent = useRef<string | null>(null)
  const state = useRef<Answer<'settings.set'>['state']>('changed')
  const isMine = (one: { by: { id: string }; reason: string }, reason: string): boolean => one.by.id === me && one.reason === reason
  return (
    <ReasonDialog
      label={t('quality.new')}
      look="main"
      title={t('quality.new.title')}
      confirm={t('quality.new.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => form.setProblems({})}
      isReady={form.isReady}
      send={async (reason) => {
        const value = form.value()
        // a name that an entry had once has a history, which this one does not go on with
        sent.current = settingOf(newName(value, new Set([...settings, ...proposals].map(({ name }) => name.replace(/^quality\./, '')))))
        state.current = (await client('settings.set', { params: { area, name: sent.current }, body: { value, replaces: null, reason } })).state
      }}
      failed={(failure) => (failure.error?.reason === 'behind' ? <Notice kind="bad">{t('quality.new.taken')}</Notice> : <Refused failure={failure} />)}
      refresh={refresh}
      at={at}
      hasArrived={({ reason }: Failure) => {
        const waits = proposals.some((one) => one.name === sent.current && isMine(one, reason))
        if (waits) state.current = 'waits'
        return waits || settings.some(({ name, change }) => name === sent.current && change !== null && isMine(change, reason))
      }}
      said={() => t(state.current === 'waits' ? 'changes.said.waits' : 'quality.new.done')}
      onDone={() => {
        form.setDraft(firstDraft(language))
        refresh()
      }}
    >
      <div ref={form.box} className="space-y-4">
        <DraftFields draft={form.draft} problems={form.problems} choices={choices} judged={judged} isTwo={isTwo} change={form.setDraft} />
      </div>
    </ReasonDialog>
  )
}

export type EntryScore = AgentScore & { id: string }
export interface OneEntryProps {
  one: EntryScore
  name: string
  setting: Setting
  rest: EntrySettings
  /** The id of the heading of this agent, which tells its buttons from those of the next one. */
  of: string
}

/** The judges of each part as they stand there now. */
const hasOf = ({ samples }: AgentScore): HasJudges => Object.fromEntries(samples.map(({ kind, judges = [] }) => [kind === 'run' ? 'first' : MORE_PARTS.find((part) => KIND_OF[part] === kind)!, judges]))

/** `adding`: judges that fit this agent and do not look at its work yet. Then the button takes them, and the form has them already. */
export function ChangeEntry({ one, name, setting, rest, of, choices, adding = [] }: OneEntryProps & { choices: KnownChoices; adding?: readonly JudgeChoice[] }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { area, refresh, at } = rest
  const sending = useSending({ ...rest, setting })
  const first = (): QualityDraft => withJudges(draftOf(language, one), adding)
  const form = useDraft(first, choices)
  const has = useRef(hasOf(one))
  const [isNew, setNew] = useState(true)
  return (
    <ReasonDialog
      label={adding.length > 0 ? t('quality.fitting.take', { count: adding.length }) : t('changes.change')}
      of={of}
      title={t('quality.change.title', { name })}
      confirm={t('changes.change.now')}
      offBecause={sending.offBecause}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody wrote before stays, as long as it is about the same value
        if (sending.isNew || isNew) {
          form.setDraft(first())
          has.current = hasOf(one)
        }
        setNew(false)
        form.setProblems({})
        sending.open()
      }}
      isReady={form.isReady}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area, name: setting.name }, body: { value: form.value(), replaces, reason } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={() => {
        setNew(true)
        refresh()
      }}
    >
      <div ref={form.box} className="space-y-4">
        <DraftFields draft={form.draft} problems={form.problems} choices={choices} has={has.current} isTwo={one.twoPeople} change={form.setDraft} />
      </div>
    </ReasonDialog>
  )
}

/** Only for one that was made in the Console: what stands in the settings file is taken away there. */
export function TakeAway({ one, name, setting, rest, of }: OneEntryProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { area, refresh, at } = rest
  const sending = useSending({ ...rest, setting })
  return (
    <ReasonDialog
      label={t('quality.takeAway')}
      of={of}
      title={t('quality.takeAway.title', { name })}
      confirm={t('quality.takeAway.now')}
      offBecause={sending.offBecause}
      confirmLook="danger"
      leave={t('changes.back.leave')}
      reasonLabel={t('changes.reason')}
      onOpen={sending.open}
      send={(reason) => sending.send((replaces) => client('settings.back', { params: { area, name: setting.name }, body: { to: 0, replaces, reason } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() ? t('changes.said.waits') : t('quality.takeAway.done'))}
      onDone={refresh}
      goesAway={!one.twoPeople}
    >
      <p className="text-label">{t('quality.takeAway.more')}</p>
      {one.twoPeople && <p className="text-label">{t('changes.rule.second')}</p>}
    </ReasonDialog>
  )
}
