/** The fields of a knowledge base: its name, who answers for it, and who may do what. For a new one and for one that is there. */
import { useId, useState, type ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { useFound } from '../../work/useFound.tsx'
import { isRole, labelsIn, LONGEST_EXAMPLE, MOST_EXAMPLES, MOST_LABELS, type Written, type Wrong } from '../settings.ts'

type Choice = Answer<'knowledge_bases.choices'> & { /** Nobody knows yet what there is. */ isComing?: boolean }
const WRONG: Record<NonNullable<Wrong[keyof Wrong]>, TextKey> = { missing: 'bases.form.missing', role: 'bases.form.badRole', days: 'bases.form.badDays', id: 'bases.form.badId', taken: 'bases.form.taken', label: 'bases.form.labels.bad', labels: 'bases.form.labels.many', examples: 'bases.form.examples.bad' }
export const wrongText = (t: ReturnType<typeof useTexts>['t'], wrong: Wrong[keyof Wrong]): string | null => (wrong ? t(WRONG[wrong], { most: wrong === 'labels' ? MOST_LABELS : MOST_EXAMPLES, longest: LONGEST_EXAMPLE }) : null)

/** What somebody chooses from. Nothing of it is needed: a role can be written too. */
export function useChoices(area: string): Choice {
  const { data, error } = useAnswer('knowledge_bases.choices', { params: { area } })
  return { ...(data ?? { roles: [], packages: [] }), isComing: !data && !error }
}

export interface SettingsFieldsProps {
  written: Written
  wrong: Wrong
  choices: Choice
  onChange(more: Partial<Written>): void
}

export function NameFields({ written: { title, about }, wrong, onChange }: SettingsFieldsProps) {
  const { t } = useTexts()
  return (
    <>
      <Field field="title" label={t('bases.form.title')} error={wrongText(t, wrong.title)}>
        {(shared) => <input {...shared} value={title} maxLength={200} onChange={(event) => onChange({ title: event.target.value })} />}
      </Field>
      <Field field="about" label={t('bases.form.about')} hint={t('bases.form.about.more')} error={null}>
        {(shared) => <textarea {...shared} rows={2} value={about} maxLength={2000} onChange={(event) => onChange({ about: event.target.value })} />}
      </Field>
    </>
  )
}

/** By these, agents search it as one with others, and the ones that fit a question are chosen. */
export function AsOneFields({ area, written: { labels, examples }, wrong, onChange }: SettingsFieldsProps & { area: string }) {
  const { t } = useTexts()
  const { data } = useAnswer('knowledge_groups.list', { params: { area } })
  const known = (data?.groups ?? []).flatMap(({ label }) => label ?? [])
  const chosen = labelsIn(labels)
  return (
    <>
      <Field field="labels" label={t('bases.form.labels')} hint={t('bases.form.labels.more')} error={wrongText(t, wrong.labels)}>
        {(shared) => (
          <>
            <input {...shared} value={labels} maxLength={800} spellCheck={false} autoCapitalize="none" onChange={(event) => onChange({ labels: event.target.value })} />
            {known.length > 0 && (
              <ul aria-label={t('bases.form.labels.known')} className="mt-2 flex flex-wrap gap-2">
                {known.map((label) => (
                  <li key={label}>
                    <Button aria-pressed={chosen.includes(label)} onClick={() => onChange({ labels: (chosen.includes(label) ? chosen.filter((one) => one !== label) : [...chosen, label]).join(', ') })}>
                      {chosen.includes(label) && <span aria-hidden>✓ </span>}
                      {label}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Field>
      <Field field="examples" label={t('bases.form.examples')} hint={t('bases.form.examples.more', { most: MOST_EXAMPLES })} error={wrongText(t, wrong.examples)}>
        {(shared) => <textarea {...shared} rows={3} value={examples} maxLength={MOST_EXAMPLES * (LONGEST_EXAMPLE + 20)} onChange={(event) => onChange({ examples: event.target.value })} />}
      </Field>
    </>
  )
}

/** On the last line of the list of roles. No role is called like this. */
const OTHER = '+'

/** `people` null: not heard yet. */
const roleWords = (t: Texts['t'], role: string, people: number | null): string => (people === null ? role : people === 0 ? t('bases.form.role.nobody', { role }) : t('bases.form.role', { role, count: people }))

export function OwnerField({ written: { owner }, wrong, choices: { roles, isComing = false }, onChange, hint, isOff = false }: SettingsFieldsProps & { hint?: string; isOff?: boolean }) {
  const { t } = useTexts()
  const [isOther, setOther] = useState(false)
  // the answer comes a moment after the form, and a role that nobody has stays what it is
  const known = owner === '' || roles.some(({ role }) => role === owner) ? roles : [{ role: owner, people: null }, ...roles]
  return (
    <Field field="owner" label={t('bases.form.owner')} hint={hint ?? t('bases.form.owner.more')} error={wrong.owner === 'missing' && !isOther ? t('bases.form.owner.missing') : wrongText(t, wrong.owner)}>
      {(shared) => (
        <>
          <select
            {...shared}
            disabled={isOff}
            value={isOther ? OTHER : owner}
            onChange={({ target: { value } }) => {
              setOther(value === OTHER)
              onChange({ owner: value === OTHER ? '' : value })
            }}
          >
            {owner === '' && !isOther && <option value="">{t(isComing ? 'shell.loading' : 'bases.form.choose')}</option>}
            {known.map(({ role, people }) => (
              <option key={role} value={role}>
                {roleWords(t, role, people)}
              </option>
            ))}
            {/* not before the others: whoever types the first letters of a role would choose this one */}
            {(!isComing || isOther) && <option value={OTHER}>{t('bases.form.otherRole')}</option>}
          </select>
          {isOther && <input aria-label={t('bases.form.otherRole.name')} value={owner} maxLength={64} spellCheck={false} autoCapitalize="none" onChange={(event) => onChange({ owner: event.target.value.trim() })} className={`mt-2 ${FIELD}`} />}
        </>
      )}
    </Field>
  )
}

const BOX = 'max-h-48 divide-y divide-subtle overflow-y-auto rounded-lg border border-control bg-paper'
const LINE = 'flex min-h-9 items-center gap-2 px-3 py-1 text-label pointer-coarse:min-h-11'

export function RolesField({ field, label, hint, chosen, without, choices: { roles }, onChoose }: { field: string; label: string; hint: string; chosen: readonly string[]; without: string; choices: { roles: ReadonlyArray<{ role: string; /** Null: nobody has said it. */ people: number | null }> }; onChoose(roles: string[]): void }) {
  const { t } = useTexts()
  const id = useId()
  const [other, setOther] = useState('')
  const [isWrong, setWrong] = useState(false)
  /** They stand at the top, where somebody sees them without looking for them. None of them moves when it is chosen or not. */
  const [first, setFirst] = useState(chosen)
  const known = [...roles, ...[...new Set([...first, ...chosen])].filter((role) => !roles.some((one) => one.role === role)).map((role) => ({ role, people: 0 }))]
    .filter(({ role }) => role !== without)
    .toSorted((one, other) => Number(first.includes(other.role)) - Number(first.includes(one.role)))
  const add = (): void => {
    const role = other.trim()
    if (role === '') return
    if (!isRole(role)) return setWrong(true)
    setWrong(false)
    setOther('')
    setFirst([role, ...first.filter((one) => one !== role)])
    if (!chosen.includes(role)) onChoose([...chosen, role])
  }
  return (
    <Choices field={field} label={label} hint={hint} error={null}>
      {known.length > 0 && (
        <ul className={BOX}>
          {known.map(({ role, people }) => (
            <li key={role}>
              <label className={LINE}>
                <input type="checkbox" checked={chosen.includes(role)} onChange={({ target: { checked } }) => onChoose(checked ? [...chosen, role] : chosen.filter((one) => one !== role))} className="size-4 shrink-0" />
                <span className="min-w-0 wrap-anywhere">{roleWords(t, role, people)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-40 text-label">
          <span className="sr-only">{t('bases.form.addRole', { list: label })}</span>
          <input
            value={other}
            maxLength={64}
            spellCheck={false}
            autoCapitalize="none"
            enterKeyHint="done"
            placeholder={t('bases.form.otherRole.name')}
            aria-invalid={isWrong}
            aria-describedby={isWrong ? id : undefined}
            onChange={(event) => setOther(event.target.value)}
            onKeyDown={(event) => {
              // it adds the role, and does not send the form
              if (event.key !== 'Enter' || other.trim() === '') return
              event.preventDefault()
              add()
            }}
            className={FIELD}
          />
        </label>
        <Button aria-label={t('bases.form.add.to', { list: label })} onClick={add}>
          {t('bases.form.add')}
        </Button>
      </div>
      {isWrong && (
        <p id={id} role="alert" className="mt-1 text-label font-medium text-destructive">
          {t('bases.form.badRole')}
        </p>
      )}
    </Choices>
  )
}

export function AccessFields({ written, choices, onChange }: SettingsFieldsProps) {
  const { t } = useTexts()
  const { owner, editors, searchers, isForAll, packages } = written
  return (
    <>
      <RolesField field="editors" label={t('bases.form.editors')} hint={t('bases.form.editors.more')} chosen={editors} without={owner} choices={choices} onChoose={(roles) => onChange({ editors: roles })} />
      <RolesField field="searchers" label={t('bases.form.searchers')} hint={t('bases.form.searchers.more')} chosen={searchers} without={owner} choices={choices} onChoose={(roles) => onChange({ searchers: roles })} />
      <Choices field="agents" label={t('bases.form.agents')} hint={t('bases.form.agents.more')} error={null}>
        <div className="space-y-1">
          {([true, false] as const).map((every) => (
            <label key={String(every)} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
              <input type="radio" name="agents" checked={isForAll === every} onChange={() => onChange({ isForAll: every })} className="size-4 shrink-0" />
              {t(every ? 'bases.form.agents.all' : 'bases.form.agents.some')}
            </label>
          ))}
        </div>
        {!isForAll && <Packages label={t('bases.form.agents.some')} chosen={packages} choices={choices} onChoose={(names) => onChange({ packages: names })} />}
      </Choices>
    </>
  )
}

/** Whose workflows bring documents. Each package is named: there is no word for all of them, and one that searches does not bring by that. */
export function WritersField({ written: { writers }, choices, onChange }: SettingsFieldsProps) {
  const { t } = useTexts()
  return (
    <Choices field="writers" label={t('bases.form.writers')} hint={t('bases.form.writers.more')} error={null}>
      <Packages label={t('bases.form.writers')} chosen={writers} choices={choices} onChoose={(names) => onChange({ writers: names })} />
    </Choices>
  )
}

function Packages({ label, chosen, choices, onChoose }: { label: string; chosen: readonly string[]; choices: Choice; onChoose(names: string[]): void }) {
  const { t } = useTexts()
  // one that is not active here any more stays on the list until somebody takes it off
  const all = [...choices.packages, ...chosen.filter((name) => !choices.packages.some((one) => one.name === name)).map((name) => ({ name, title: name }))]
  const { found, field } = useFound(all, { textsOf: ({ name, title }) => [name, title] })
  if (all.length === 0) return <p className="text-label text-secondary">{t('bases.form.agents.none')}</p>
  return (
    <div className="mt-1 space-y-2">
      {field}
      {found.length === 0 && <p className="text-label">{t('shell.list.found', { count: 0 })}</p>}
      <ul aria-label={label} className={`${BOX} empty:hidden`}>
        {found.map(({ name, title }) => (
          <li key={name}>
            <label className={LINE}>
              <input type="checkbox" checked={chosen.includes(name)} onChange={({ target: { checked } }) => onChoose(checked ? [...chosen, name] : chosen.filter((one) => one !== name))} className="size-4 shrink-0" />
              <span className="min-w-0 wrap-anywhere">
                {visible(title)} {title !== name && <span className="text-secondary">{name}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function RuleFields({ written: { forTests, keepDays }, wrong, onChange }: SettingsFieldsProps) {
  const { t } = useTexts()
  return (
    <>
      <OnOff isOn={forTests} name={t('bases.form.forTests')} more={t('bases.form.forTests.more')} onTurn={(isOn) => onChange({ forTests: isOn })} />
      <Field field="keepDays" label={t('bases.form.keepDays')} hint={t('bases.form.keepDays.more')} error={wrongText(t, wrong.keepDays)}>
        {({ className, ...shared }) => <input {...shared} inputMode="numeric" value={keepDays} maxLength={5} onChange={(event) => onChange({ keepDays: event.target.value })} className={`${className} max-w-28`} />}
      </Field>
    </>
  )
}

export const ApprovalField = ({ written: { needsApproval }, onChange }: SettingsFieldsProps) => {
  const { t } = useTexts()
  return <OnOff isOn={needsApproval} name={t('bases.form.needsApproval')} more={t('bases.form.needsApproval.more')} onTurn={(isOn) => onChange({ needsApproval: isOn })} />
}

function OnOff({ isOn, name, more, onTurn }: { isOn: boolean; name: string; more: ReactNode; onTurn(isOn: boolean): void }) {
  const id = useId()
  return (
    <div>
      <label className="flex min-h-9 items-center gap-3 text-label font-medium pointer-coarse:min-h-11">
        <Switch isOn={isOn} onTurn={onTurn} aria-describedby={id} />
        <span className="min-w-0">{name}</span>
      </label>
      <p id={id} className="ps-12 text-label text-secondary">
        {more}
      </p>
    </div>
  )
}
