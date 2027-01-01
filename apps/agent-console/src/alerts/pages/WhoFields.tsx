/** Whom an email goes to: everybody with one of these roles, and these addresses. Alerts, budgets and planned reports ask for it alike. */
import type { ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Check } from '../../ui/Check.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { roleTitle, RUNTIME_ROLES } from '../shared.ts'
import type { AlertsOfArea } from '../words.ts'

interface WhoFieldsProps {
  /** What the names of its two fields begin with. */
  field: string
  /** Those of the area, and how many people have each. */
  roles: AlertsOfArea['roles']
  chosen: { roles: readonly string[]; people: string }
  wrong: { who?: ReactNode; people?: ReactNode }
  change(next: { roles: string[] } | { people: string }, field: 'who' | 'people'): void
  /** Above the roles. */
  children?: ReactNode
}

export function WhoFields({ field, roles, chosen, wrong, change, children }: WhoFieldsProps) {
  const texts = useTexts()
  const { t } = texts
  const people = new Map(roles.map((one) => [one.role, one.people]))
  const names = [...new Set([...RUNTIME_ROLES, ...roles.map(({ role }) => role).toSorted(), ...chosen.roles])]
  const turn = (role: string, isOn: boolean): void => change({ roles: names.filter((one) => (one === role ? isOn : chosen.roles.includes(one))) }, 'who')
  return (
    <>
      <Choices field={`${field}.who`} label={t('alerts.form.who')} error={wrong.who ?? null}>
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {children}
          {names.map((role) => (
            <Check key={role} label={t('alerts.form.who.role', { role: roleTitle(texts, role), count: people.get(role) ?? 0 })} isOn={chosen.roles.includes(role)} set={(isOn) => turn(role, isOn)} />
          ))}
        </div>
      </Choices>
      <Field field={`${field}.people`} label={t('alerts.form.people')} hint={t('alerts.form.people.hint')} error={wrong.people ?? null}>
        {(shared) => <textarea {...shared} rows={2} maxLength={13_000} spellCheck={false} autoCapitalize="none" value={chosen.people} onChange={(event) => change({ people: event.target.value }, 'people')} />}
      </Field>
    </>
  )
}
