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
import { KnownPart } from '../../ui/Page.tsx'
import { Choices as ChoicesOf, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type Choices, type DraftField, draftOf, expected, firstDraft, type JudgeChoice, newName, offerOf, priceOf, type Problems, type QualityDraft, type QualityValue, RUNS_OF_PRICE, valueOf, withJudges, withoutJudge } from '../form.ts'
import { type AgentScore, HIGHEST, type JudgeOfEntry, keyOf, LOWEST, type ScaleOfJudge, type UpTo, whyText } from '../words.ts'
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
  has?: ReadonlyArray<JudgeOfEntry>
  isTwo: boolean
  change(draft: QualityDraft): void
}

function DraftFields({ draft, problems, choices, judged, has = [], isTwo, change }: DraftProps) {
  const { t } = useTexts()
  const errorOf = (field: DraftField): string | null => (problems[field] ? t(problems[field]) : null)
  const agents = choices.data?.agents.filter((one) => !judged?.includes(keyOf(one))) ?? []
  const agent = choices.data?.agents.find((one) => keyOf(one) === draft.agent)
  const input = (field: 'percent' | 'atLeast' | 'atMost' | 'money' | 'warnUnder', { hint, isWhole = false }: { hint?: string; isWhole?: boolean } = {}) => (
    <Field field={field} label={t(`quality.form.${field}`, { least: LOWEST, most: HIGHEST })} hint={hint} error={errorOf(field)}>
      {(shared) => <input {...shared} inputMode={isWhole ? 'numeric' : 'decimal'} autoComplete="off" maxLength={20} value={draft[field]} onChange={(event) => change({ ...draft, [field]: event.target.value })} />}
    </Field>
  )
  return (
    <>
      <p className="text-label">{t('quality.rule.model')}</p>
      {judged && (
        <Field field="agent" label={t('quality.form.agent')} error={errorOf('agent')}>
          {(shared) => (
            // another agent has other judges
            <select {...shared} value={draft.agent} onChange={(event) => change({ ...draft, agent: event.target.value, judges: [], severities: {} })}>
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
        {(agent || !judged) && <Judges draft={draft} agent={agent} has={has} error={errorOf('judges')} change={change} />}
      </KnownPart>
      <div className="grid gap-4 sm:grid-cols-3">
        {input('percent')}
        {input('atLeast', { isWhole: true })}
        {input('atMost', { isWhole: true })}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {input('money', { hint: t('quality.form.money.hint') })}
        {input('warnUnder', { hint: t('quality.form.warnUnder.hint') })}
      </div>
      {agent && <Expected draft={draft} agent={agent} />}
      <ul className="space-y-1 text-label">
        <li>{t(judged ? 'quality.form.rule.new' : 'quality.form.rule')}</li>
        {isTwo && <li>{t('changes.rule.second')}</li>}
      </ul>
    </>
  )
}

/** Those that can look at this agent: the ones that fit it first, each with why, with what a hundred runs cost, and with how bad a finding is once it is taken. */
function Judges({ draft, agent, has, error, change }: { draft: QualityDraft; agent: Choices[number] | undefined; has: ReadonlyArray<JudgeOfEntry>; error: string | null; change: DraftProps['change'] }) {
  const texts = useTexts()
  const { t, language } = texts
  const box = useRef<HTMLDivElement>(null)
  const able = agent?.judges ?? []
  const past = has.filter((one) => !able.some((other) => other.id === one.id))
  const { own, offered, possible, nothing } = offerOf(agent ?? { judges: [], others: [] }, draft.judges)
  const left = offered.filter(({ id }) => !draft.judges.includes(id))
  const price = priceOf(offered)
  const row = (judge: Omit<RowProps, 'draft' | 'change'>) => <JudgeRow key={judge.id} {...judge} draft={draft} change={change} />
  const rows = (judges: readonly JudgeChoice[]) => judges.map(({ severity, ...one }) => row({ ...one, ofPackage: severity, says: <>{one.fits && <span className="block">{whyText(texts, one.fits)}</span>}<CostOf judge={one} /></>}))
  return (
    <ChoicesOf field="judges" label={t('quality.form.judges')} error={error}>
      <div ref={box} tabIndex={-1} className="space-y-3">
        {able.length + past.length === 0 && <p className="text-label text-secondary">{t('quality.form.judges.none')}</p>}
        {past.length > 0 && <div>{past.map(({ id, title, scale, ofPackage }) => row({ id, title, about: null, scale, ofPackage, proposed: null, says: t('quality.form.judge.past')}))}</div>}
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
              <span>{price === null ? t('quality.fit.togetherUnknown') : price === 0 ? t('quality.fit.togetherNothing') : t('quality.fit.together', { amount: dollarsIn(language, price.toFixed(6)) })}</span>
            </div>
            {rows(offered)}
          </Group>
        )}
        {possible.length > 0 && <Group title={t('quality.fit.possible')}>{rows(possible)}</Group>}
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
  says: ReactNode
  draft: QualityDraft
  change: DraftProps['change']
}

function JudgeRow({ id: judge, title, about, scale, ofPackage, proposed, says, draft, change }: RowProps) {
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

function CostOf({ judge: { role, isMissing, costUsd } }: { judge: Pick<JudgeChoice, 'role' | 'isMissing' | 'costUsd'> }) {
  const { t, language } = useTexts()
  if (role === null) return t('quality.form.judge.program')
  if (isMissing) return t('quality.form.judge.noModel', { role: visible(role) })
  return costUsd === null ? t('quality.form.judge.noPrice') : t('quality.form.judge.cost', { amount: dollarsIn(language, (costUsd * RUNS_OF_PRICE).toFixed(6)) })
}

/** What it is going to cost, from what the last seven days were like. */
function Expected({ draft, agent }: { draft: QualityDraft; agent: Choices[number] }) {
  const { t, language } = useTexts()
  const read = valueOf(draft, scalesOf(agent))
  // as long as something is missing, nobody can say it
  if ('problems' in read) return null
  const { runs, judged, costUsd, forMoney } = expected(agent, { ...read.value, judges: draft.judges })
  const count = (number: number): string => number.toLocaleString(language, { maximumFractionDigits: number < 10 ? 1 : 0 })
  return (
    <div data-expected className="rounded-lg bg-sunken px-3 py-2 text-label">
      {runs === 0 ? (
        <p>{t('quality.form.expected.noRuns')}</p>
      ) : (
        <>
          <p>{costUsd === null ? t('quality.form.expected.noPrice', { runs: count(runs) }) : t('quality.form.expected', { runs: count(runs), judged: count(judged), amount: dollarsIn(language, costUsd.toFixed(6)) })}</p>
          {costUsd !== null && forMoney < judged && <p className="font-medium">{t('quality.form.expected.tooLittle', { count: forMoney, money: dollarsIn(language, read.value.money) })}</p>}
        </>
      )}
    </div>
  )
}

const scalesOf = (agent: Choices[number] | undefined): Map<string, ScaleOfJudge> => new Map(agent?.judges.map(({ id, scale }) => [id, scale]))

/** The fields of a dialog, with what is wrong at them. */
function useDraft(first: () => QualityDraft, choices: KnownChoices) {
  const [draft, setDraft] = useState(first)
  const [problems, setProblems] = useState<Problems>({})
  const box = useRef<HTMLDivElement>(null)
  const read = () => valueOf(draft, scalesOf(choices.data?.agents.find((one) => keyOf(one) === draft.agent)))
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

export interface OneEntryProps {
  one: AgentScore & { id: string; setting: NonNullable<AgentScore['setting']> }
  name: string
  setting: Setting
  rest: EntrySettings
}

/** `adding`: judges that fit this agent and do not look at its work yet. Then the button takes them, and the form has them already. */
export function ChangeEntry({ one, name, setting, rest, choices, adding = [] }: OneEntryProps & { choices: KnownChoices; adding?: readonly JudgeChoice[] }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { area, refresh, at } = rest
  const sending = useSending({ ...rest, setting })
  const first = (): QualityDraft => withJudges(draftOf(language, one, one.setting), adding)
  const form = useDraft(first, choices)
  const has = useRef(one.setting.judges)
  const [isNew, setNew] = useState(true)
  return (
    <ReasonDialog
      label={adding.length > 0 ? t('quality.fitting.take', { count: adding.length }) : t('changes.change')}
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
          has.current = one.setting.judges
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
export function TakeAway({ one, name, setting, rest }: OneEntryProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { area, refresh, at } = rest
  const sending = useSending({ ...rest, setting })
  return (
    <ReasonDialog
      label={t('quality.takeAway')}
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
