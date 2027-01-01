/** What a person says about a limit: for whom, how much, in which time, and what happens at the end of it. The box for a new one and the dialog for a change have the same fields. */
import { type ReactNode, type RefObject, useDeferredValue, useId, useRef, useState } from 'react'
import { type AgentChoices, useAgentChoices } from '../../agents/use-agent-choices.ts'
import { WhoFields } from '../../alerts/pages/WhoFields.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Check } from '../../ui/Check.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { type BudgetDraft, type BudgetValue, closes, type DraftField, FOR_IN_FORM, type ForInForm, mayAskCalls, type Problems, valueOf } from '../form.ts'
import { AT_END, limitIn, PER, rolls, WHAT } from '../words.ts'

interface DraftProps {
  area: AreaOfMe
  draft: BudgetDraft
  problems: Problems
  /** For whom it is, is chosen too. A limit that is there stays the one of whom it is. */
  isNew: boolean
  change(draft: BudgetDraft): void
}

export function DraftFields({ area, draft, problems, isNew, change }: DraftProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const errorOf = (field: DraftField): string | null => (problems[field] ? t(problems[field]) : null)
  const read = valueOf({ ...draft, for: 'area', says: draft.says || '-', isTelling: false })
  const isClosing = closes(draft)
  return (
    <>
      {isNew && <ForWhom area={area} draft={draft} errorOf={errorOf} change={change} />}
      <div className="grid gap-3 sm:grid-cols-2">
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
      </div>
      <div>
        <p aria-hidden className="mb-1 text-label font-medium">{t('budgets.form.per')}</p>
        <Segments label={t('budgets.form.per')} field="per" describedBy={`${id}-read`} options={PER.map((per) => ({ id: per, name: t(`budgets.form.per.${per}`) }))} chosen={draft.per} onChoose={(per) => change({ ...draft, per })} />
        {/* how the page has read the number, and what this time is */}
        <p id={`${id}-read`} className="mt-1 text-label text-secondary">
          {isClosing ? t('budgets.form.closes') : 'value' in read ? t(rolls(draft.per) ? 'budgets.form.read.rolls' : 'budgets.form.read', { limit: limitIn(texts, draft, String(read.value.money ?? read.value.tokens ?? read.value.runs)) }) : t(rolls(draft.per) ? 'budgets.form.rolls' : 'budgets.form.zone')}
        </p>
      </div>
      {!isClosing && (
        <Field field="atEnd" label={t('budgets.column.end')} error={null}>
          {({ 'aria-describedby': _, ...shared }) => (
            <>
              <select {...shared} aria-describedby={`${id}-end`} value={draft.atEnd} onChange={(event) => change({ ...draft, atEnd: event.target.value as BudgetDraft['atEnd'] })}>
                {AT_END.map((end) => (
                  <option key={end} value={end}>
                    {t(`budgets.end.${end}`)}
                  </option>
                ))}
              </select>
              <p id={`${id}-end`} className="mt-1 text-label text-secondary">{t(`budgets.end.${draft.atEnd}.more`)}</p>
            </>
          )}
        </Field>
      )}
      {!isClosing && mayAskCalls(draft) && (
        <div>
          <Check label={t('budgets.form.calls')} isOn={draft.asksCalls} set={(asksCalls) => change({ ...draft, asksCalls })} />
          <p className="ps-6 text-label text-secondary">{t(draft.asksCalls ? 'budgets.form.calls.on' : 'budgets.form.calls.off')}</p>
        </div>
      )}
      {(isClosing || draft.atEnd !== 'warn') && (
        <Field field="says" label={t('budgets.form.says')} hint={t(isClosing ? 'budgets.form.says.closed' : 'budgets.form.says.hint')} error={errorOf('says')}>
          {(shared) => <input {...shared} autoComplete="off" maxLength={300} value={draft.says} onChange={(event) => change({ ...draft, says: event.target.value })} />}
        </Field>
      )}
      {!isClosing && area.features?.includes('alerts') && <Tells area={area} draft={draft} errorOf={errorOf} change={change} />}
    </>
  )
}

interface PartOfForm extends Pick<DraftProps, 'area' | 'draft' | 'change'> {
  errorOf(field: DraftField): string | null
}

function ForWhom({ area, draft, errorOf, change }: PartOfForm) {
  const { t } = useTexts()
  const choices = useAgentChoices(area.id, draft.for === 'package' || draft.for === 'agent')
  // whoever does not see the keys of the area names none
  const offered = FOR_IN_FORM.filter((whom) => (whom !== 'one_person' || maySee({ needs: 'people.list' }, area.roles)) && (whom !== 'one_key' || maySee({ needs: 'access_keys.list' }, area.roles)))
  return (
    <>
      <Field field="for" label={t('budgets.form.for')} error={null}>
        {(shared) => (
          <select {...shared} value={draft.for} onChange={(event) => change({ ...draft, for: event.target.value as ForInForm, whose: null })}>
            {offered.map((whom) => (
              <option key={whom} value={whom}>
                {whom === 'area' ? t('budgets.for.area', { name: visible(area.name) }) : t(whom === 'other_packages' || whom === 'person' || whom === 'access_key' ? `budgets.for.${whom}` : `budgets.form.for.${whom}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {draft.for === 'package' && <Chosen field="package" label={t('budgets.form.package')} error={errorOf('package')} choices={choices} options={(all) => all.packages.map((one) => [one.id, visible(one.title)])} value={draft.package} set={(value) => change({ ...draft, package: value })} />}
      {draft.for === 'agent' && <Chosen field="agent" label={t('budgets.form.agent')} error={errorOf('agent')} choices={choices} options={(all) => all.agents.map((one) => [`${one.package}/${one.id}`, t('budgets.form.agent.of', { agent: visible(one.title), package: visible(one.packageTitle) })])} value={draft.agent} set={(agent) => change({ ...draft, agent })} />}
      {draft.for === 'one_person' && <OnePerson area={area.id} draft={draft} errorOf={errorOf} change={change} />}
      {draft.for === 'one_key' && <OneKey area={area.id} draft={draft} errorOf={errorOf} change={change} />}
      {(draft.for === 'person' || draft.for === 'access_key' || draft.for === 'other_packages' || draft.for === 'one_person' || draft.for === 'one_key') && <p className="text-label text-secondary">{t(`budgets.form.about.${draft.for}`)}</p>}
      {draft.for === 'area' && <p className="text-label text-secondary">{t('budgets.form.about.units')}</p>}
    </>
  )
}

function Chosen({ field, label, error, choices, options, value, set }: { field: DraftField; label: string; error: string | null; choices: AgentChoices | null; options(all: AgentChoices): Array<readonly [string, string]>; value: string; set(value: string): void }) {
  const { t } = useTexts()
  return (
    <Field field={field} label={label} error={error}>
      {(shared) => (
        <select {...shared} value={value} onChange={(event) => set(event.target.value)}>
          <option value="">{t(choices === null ? 'shell.loading' : 'inbox.field.choose')}</option>
          {choices &&
            options(choices).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
      )}
    </Field>
  )
}

type OneProps = Omit<PartOfForm, 'area'> & { area: string }
const MOST_NAMES = 100

function OnePerson({ area, ...rest }: OneProps) {
  const [search, setSearch] = useState('')
  const wanted = useDeferredValue(search).trim()
  const { data } = useAnswer('people.list', { params: { area }, query: { limit: MOST_NAMES, ...(wanted !== '' && { search: wanted }) } })
  return <OneOfMany {...rest} whom="person" search={search} setSearch={setSearch} isMore={data ? data.more : false} all={data?.people.map(({ id, name, email }) => ({ id, name, more: email }))} />
}

function OneKey({ area, ...rest }: OneProps) {
  const [search, setSearch] = useState('')
  const wanted = useDeferredValue(search).trim()
  const { data } = useAnswer('access_keys.list', { params: { area }, query: { limit: MOST_NAMES, only: 'working', ...(wanted !== '' && { search: wanted }) } })
  return <OneOfMany {...rest} whom="key" search={search} setSearch={setSearch} isMore={data ? data.next !== null : false} all={data?.keys.map(({ id, name, start }) => ({ id, name, more: `${start}…` }))} />
}

/** One of a list that may be long: then a field above it makes it shorter. */
function OneOfMany({ whom, draft, errorOf, change, search, setSearch, isMore, all }: Omit<OneProps, 'area'> & { whom: 'person' | 'key'; search: string; setSearch(search: string): void; isMore: boolean; all: ReadonlyArray<{ id: string; name: string; more: string | null }> | undefined }) {
  const { t } = useTexts()
  const { whose } = draft
  // the chosen one stays in the list, whatever somebody looks for now
  const shown = [...(whose && !all?.some(({ id }) => id === whose.id) ? [{ ...whose, more: null }] : []), ...(all ?? [])]
  return (
    <>
      {(isMore || search !== '') && (
        <label className="block text-label">
          <span className="mb-1 block font-medium">{t('budgets.form.find')}</span>
          <input type="search" autoComplete="off" maxLength={200} value={search} onChange={(event) => setSearch(event.target.value)} className={FIELD} />
        </label>
      )}
      <Field field="whose" label={t(`budgets.form.${whom}`)} error={errorOf('whose')}>
        {(shared) => (
          <select {...shared} value={whose?.id ?? ''} onChange={(event) => change({ ...draft, whose: shown.find(({ id }) => id === event.target.value) ?? null })}>
            <option value="">{t(all === undefined ? 'shell.loading' : 'inbox.field.choose')}</option>
            {shown.map(({ id, name, more }) => (
              <option key={id} value={id}>
                {visible(name) + (more ? ` (${visible(more)})` : '')}
              </option>
            ))}
          </select>
        )}
      </Field>
    </>
  )
}

/** Who gets an email when it is used up. */
function Tells({ area, draft, errorOf, change }: PartOfForm) {
  const { t } = useTexts()
  const { data } = useAnswer('alerts.list', { params: { area: area.id } })
  const box = useId()
  return (
    <div className="space-y-3">
      <label className="flex min-h-8 items-center gap-3 text-label pointer-coarse:min-h-11">
        <Switch isOn={draft.isTelling} onTurn={(isTelling) => change({ ...draft, isTelling })} />
        <span className="min-w-0 font-medium">{t('budgets.form.tell')}</span>
      </label>
      {draft.isTelling && (
        <div id={box} className="space-y-3 sm:ps-12">
          <WhoFields field="tell" roles={data?.roles ?? []} chosen={draft} wrong={{ who: errorOf('who'), people: errorOf('people') }} change={(next) => change({ ...draft, ...next })} />
          {data?.sendsMail === false && <p className="text-label font-medium text-destructive">{t('budgets.form.tell.noMail')}</p>}
        </div>
      )}
    </div>
  )
}

export interface DraftOfLimit {
  draft: BudgetDraft
  problems: Problems
  box: RefObject<HTMLDivElement>
  setDraft(draft: BudgetDraft): void
  forget(): void
  isReady(): boolean
  value(): BudgetValue
}

const PLACE: Partial<Record<DraftField, string>> = { who: 'tell.who', people: 'tell.people' }

/** The fields of a form, with what is wrong at them. */
export function useDraft(first: () => BudgetDraft): DraftOfLimit {
  const [draft, setDraft] = useState(first)
  const [problems, setProblems] = useState<Problems>({})
  const box = useRef<HTMLDivElement>(null)
  return {
    draft, problems, box, setDraft,
    forget: () => setProblems({}),
    /** False, and the first wrong field has the focus: nothing is sent. */
    isReady() {
      const read = valueOf(draft)
      const found = 'problems' in read ? read.problems : {}
      setProblems(found)
      const [wrong] = Object.keys(found) as DraftField[]
      if (wrong !== undefined) box.current?.querySelector<HTMLElement>(`[data-field="${PLACE[wrong] ?? wrong}"] :is(input, select, textarea)`)?.focus()
      return wrong === undefined
    },
    value: () => (valueOf(draft) as { value: BudgetValue }).value,
  }
}

/** What holds for every limit, whatever stands in the fields. */
export const RulesOfLimit = ({ isTwo, children }: { isTwo: boolean; children?: ReactNode }) => {
  const { t } = useTexts()
  return (
    <ul className="space-y-1 text-label">
      {children}
      <li>{t('budgets.form.rule')}</li>
      {isTwo && <li>{t('changes.rule.second')}</li>}
    </ul>
  )
}
