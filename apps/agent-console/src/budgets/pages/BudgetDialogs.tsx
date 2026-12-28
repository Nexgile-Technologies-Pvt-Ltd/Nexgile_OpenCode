/** Makes, changes and takes away a budget. It is a setting of the area, so each change has a reason, stands in the list of changes, and may need a second administrator. */
import { useEffect, useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { type SettingButtonProps, useSending } from '../../settings/pages/SettingButtons.tsx'
import type { Setting } from '../../settings/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type BudgetDraft, type DraftField, draftOf, EMPTY_DRAFT, newName, type Problems, valueOf } from '../form.ts'
import { AT_END, FOR, limitIn, nameOf, type OwnBudget, PER, WHAT, writtenAmount } from '../words.ts'

type Agents = Answer<'agents.list'>['agents']
/** The setting of a budget. */
export const settingOf = (id: string): string => `budgets.${id}`

export interface BudgetSettings extends Omit<SettingButtonProps, 'setting'> {
  settings: readonly Setting[]
}

interface DraftProps {
  area: AreaOfMe
  draft: BudgetDraft
  problems: Problems
  /** Of a new budget: for whom it is. */
  choices?: { agents: Agents; packages: ReadonlyArray<{ id: string; title: string }> } | null
  isTwo: boolean
  change(draft: BudgetDraft): void
}

function DraftFields({ area, draft, problems, choices, isTwo, change }: DraftProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const errorOf = (field: DraftField): string | null => (problems[field] ? t(problems[field]) : null)
  const read = valueOf({ ...draft, for: 'area' })
  return (
    <>
      {choices !== undefined && (
        <>
          <Field field="for" label={t('budgets.form.for')} error={null}>
            {(shared) => (
              <select {...shared} value={draft.for} onChange={(event) => change({ ...draft, for: event.target.value as BudgetDraft['for'] })}>
                {FOR.map((whom) => (
                  <option key={whom} value={whom}>
                    {whom === 'area' ? t('budgets.for.area', { name: visible(area.name) }) : t(whom === 'package' || whom === 'agent' ? `budgets.form.for.${whom}` : `budgets.for.${whom}`, { name: '' })}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {draft.for === 'package' && (
            <Field field="package" label={t('budgets.form.package')} error={errorOf('package')}>
              {(shared) => (
                <select {...shared} value={draft.package} onChange={(event) => change({ ...draft, package: event.target.value })}>
                  <option value="">{t(choices === null ? 'shell.loading' : 'inbox.field.choose')}</option>
                  {choices?.packages.map((one) => (
                    <option key={one.id} value={one.id}>
                      {visible(one.title)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {draft.for === 'agent' && (
            <Field field="agent" label={t('budgets.form.agent')} error={errorOf('agent')}>
              {(shared) => (
                <select {...shared} value={draft.agent} onChange={(event) => change({ ...draft, agent: event.target.value })}>
                  <option value="">{t(choices === null ? 'shell.loading' : 'inbox.field.choose')}</option>
                  {choices?.agents.map((one) => (
                    <option key={`${one.package}/${one.id}`} value={`${one.package}/${one.id}`}>
                      {t('budgets.form.agent.of', { agent: visible(one.title), package: visible(one.packageTitle) })}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {(draft.for === 'person' || draft.for === 'access_key' || draft.for === 'other_packages') && <p className="text-label text-secondary">{t(`budgets.form.about.${draft.for}`)}</p>}
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field field="amount" label={t('budgets.form.amount')} error={errorOf('amount')}>
          {(shared) => <input {...shared} inputMode={draft.what === 'money' ? 'decimal' : 'numeric'} autoComplete="off" maxLength={20} value={draft.amount} onChange={(event) => change({ ...draft, amount: event.target.value })} />}
        </Field>
        <Field field="what" label={t('budgets.form.what')} error={null}>
          {(shared) => (
            <select {...shared} value={draft.what} onChange={(event) => change({ ...draft, what: event.target.value as BudgetDraft['what'] })}>
              {WHAT.map((what) => (
                <option key={what} value={what}>
                  {t(`budgets.unit.${what}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field field="per" label={t('budgets.form.per')} error={null}>
          {(shared) => (
            <select {...shared} value={draft.per} onChange={(event) => change({ ...draft, per: event.target.value as BudgetDraft['per'] })}>
              {PER.map((per) => (
                <option key={per} value={per}>
                  {t(`budgets.form.per.${per}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {/* how the page has read the number */}
      <p className="text-label text-secondary">{'value' in read ? t('budgets.form.read', { limit: limitIn(texts, draft, String(read.value.money ?? read.value.tokens ?? read.value.runs)) }) : t('budgets.form.zone')}</p>
      <Choices field="atEnd" label={t('budgets.column.end')} error={null}>
        {AT_END.map((end) => (
          <label key={end} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-end`} className="mt-1 size-4 shrink-0" checked={draft.atEnd === end} onChange={() => change({ ...draft, atEnd: end })} />
            <span className="min-w-0">
              <span className="block font-medium">{t(`budgets.end.${end}`)}</span>
              <span className="block text-secondary">{t(`budgets.end.${end}.more`)}</span>
            </span>
          </label>
        ))}
      </Choices>
      <ul className="space-y-1 text-label">
        <li>{t('budgets.form.rule')}</li>
        {isTwo && <li>{t('changes.rule.second')}</li>}
      </ul>
    </>
  )
}

/** The fields of a dialog, with what is wrong at them. */
function useDraft(first: () => BudgetDraft) {
  const [draft, setDraft] = useState(first)
  const [problems, setProblems] = useState<Problems>({})
  const box = useRef<HTMLDivElement>(null)
  return {
    draft, problems, box, setDraft, setProblems,
    /** Null, and the first wrong field has the focus: nothing is sent. */
    isReady(): boolean {
      const read = valueOf(draft)
      const found = 'problems' in read ? read.problems : {}
      setProblems(found)
      const [wrong] = Object.keys(found)
      if (wrong !== undefined) box.current?.querySelector<HTMLElement>(`[data-field="${wrong}"] :is(input, select)`)?.focus()
      return wrong === undefined
    },
    value: () => (valueOf(draft) as { value: object & { for: OwnBudget['for']; per: OwnBudget['per'] } }).value,
  }
}

/** All agents and packages of the area: a list of them comes in pages. It is asked for when the dialog opens. */
function useChoices(area: string, isOpen: boolean): DraftProps['choices'] {
  const { client } = useConsole()
  const [choices, setChoices] = useState<NonNullable<DraftProps['choices']> | null>(null)
  useEffect(() => {
    if (!isOpen) return
    const over = new AbortController()
    const ask = async (): Promise<void> => {
      const agents: Agents = []
      for (let found = Infinity; agents.length < found; ) {
        const page = await client('agents.list', { params: { area }, query: { from: agents.length, limit: 200 } }, { signal: over.signal })
        agents.push(...page.agents)
        found = page.agents.length === 0 ? 0 : page.found
      }
      const { packages } = await client('releases.list', { params: { area }, query: { limit: 1 } }, { signal: over.signal })
      const titles = new Map(agents.map((one) => [one.package, one.packageTitle]))
      setChoices({ agents, packages: [...new Set([...packages, ...titles.keys()])].map((id) => ({ id, title: titles.get(id) ?? id })).toSorted((a, b) => a.title.localeCompare(b.title)) })
    }
    // the connection of the Console says it already when nobody answers, and the list stays empty
    ask().catch(() => undefined)
    return () => over.abort()
  }, [client, area, isOpen])
  return choices
}

export function NewBudget({ area, me, settings, proposals, at, refresh, isTwo }: Omit<BudgetSettings, 'area'> & { area: AreaOfMe; isTwo: boolean }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const form = useDraft(() => EMPTY_DRAFT)
  const [isOpen, setOpen] = useState(false)
  const choices = useChoices(area.id, isOpen)
  const sent = useRef<string | null>(null)
  const state = useRef<Answer<'settings.set'>['state']>('changed')
  const isMine = (one: { by: { id: string }; reason: string }, reason: string): boolean => one.by.id === me && one.reason === reason
  return (
    <ReasonDialog
      label={t('budgets.new')}
      look="main"
      title={t('budgets.new')}
      confirm={t('budgets.new.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        setOpen(true)
        form.setProblems({})
      }}
      isReady={form.isReady}
      send={async (reason) => {
        const value = form.value()
        // a name that a budget had once has a history, which this one does not go on with
        sent.current = settingOf(newName(value, new Set(settings.map(({ name }) => name.replace(/^budgets\./, '')))))
        state.current = (await client('settings.set', { params: { area: area.id, name: sent.current }, body: { value, replaces: null, reason } })).state
      }}
      failed={(failure) => (failure.error?.reason === 'behind' ? <Notice kind="bad">{t('budgets.new.taken')}</Notice> : <Refused failure={failure} />)}
      refresh={refresh}
      at={at}
      hasArrived={({ reason }: Failure) => {
        const waits = proposals.some((one) => one.name === sent.current && isMine(one, reason))
        if (waits) state.current = 'waits'
        return waits || settings.some(({ name, change }) => name === sent.current && change !== null && isMine(change, reason))
      }}
      said={() => t(state.current === 'waits' ? 'changes.said.waits' : 'budgets.new.done')}
      onDone={() => {
        form.setDraft(EMPTY_DRAFT)
        refresh()
      }}
    >
      <div ref={form.box} className="space-y-4">
        <DraftFields area={area} draft={form.draft} problems={form.problems} choices={choices} isTwo={isTwo} change={form.setDraft} />
      </div>
    </ReasonDialog>
  )
}

export interface OneBudgetProps {
  area: AreaOfMe
  budget: OwnBudget
  setting: Setting
  rest: BudgetSettings
}

export function ChangeBudget({ area, budget, setting, rest }: OneBudgetProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { refresh, at } = rest
  const sending = useSending({ ...rest, setting })
  const first = (): BudgetDraft => draftOf(budget, writtenAmount(language, budget.limit))
  const form = useDraft(first)
  return (
    <ReasonDialog
      label={t('changes.change')}
      title={t('budgets.change.title', { name: nameOf(texts, budget, area.name) })}
      confirm={t('changes.change.now')}
      offBecause={sending.offBecause}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody wrote before stays, as long as it is about the same value
        if (sending.isNew || form.draft.amount === '') form.setDraft(first())
        form.setProblems({})
        sending.open()
      }}
      isReady={form.isReady}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area: area.id, name: setting.name }, body: { value: form.value(), replaces, reason } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={refresh}
    >
      <div ref={form.box} className="space-y-4">
        <DraftFields area={area} draft={form.draft} problems={form.problems} isTwo={budget.twoPeople} change={form.setDraft} />
      </div>
    </ReasonDialog>
  )
}

/** Only for one that was made in the Console: what stands in the settings file is taken away there. */
export function TakeAway({ area, budget, setting, rest }: OneBudgetProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { refresh, at } = rest
  const sending = useSending({ ...rest, setting })
  return (
    <ReasonDialog
      label={t('budgets.takeAway')}
      title={t('budgets.takeAway.title', { name: nameOf(texts, budget, area.name) })}
      confirm={t('budgets.takeAway.now')}
      offBecause={sending.offBecause}
      confirmLook="danger"
      leave={t('changes.back.leave')}
      reasonLabel={t('changes.reason')}
      onOpen={sending.open}
      send={(reason) => sending.send((replaces) => client('settings.back', { params: { area: area.id, name: setting.name }, body: { to: 0, replaces, reason } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() ? t('changes.said.waits') : t('budgets.takeAway.done'))}
      onDone={refresh}
      goesAway={!budget.twoPeople}
    >
      <p className="text-label">{t('budgets.takeAway.more')}</p>
      {budget.twoPeople && <p className="text-label">{t('changes.rule.second')}</p>}
    </ReasonDialog>
  )
}
