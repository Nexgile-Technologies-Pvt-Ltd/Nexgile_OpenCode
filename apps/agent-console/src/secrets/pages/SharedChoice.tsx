/** In a form that asks for a secret: it is typed there, or it is one of the area that has a name already. Without such a secret there is nothing to choose. */
import type { ReactNode } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { isHere, maySee } from '../../pages/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'

interface SharedChoiceProps {
  area: AreaOfMe
  /** Which of several secrets it is about. */
  of?: string | null
  /** The short name of the one that is chosen. Null: it gets its own. */
  chosen: string | null
  choose(name: string | null): void
  error?: ReactNode
}

export function SharedChoice({ area, of = null, chosen, choose, error = null }: SharedChoiceProps) {
  const { t } = useTexts()
  const isPossible = isHere({ feature: 'connections' }, area) && maySee({ needs: 'secrets.choices' }, area.roles)
  const { data } = useAnswer('secrets.choices', { params: { area: area.id } }, { waits: !isPossible })
  const secrets = data?.secrets.filter(({ name, hasValue }) => hasValue || name === chosen) ?? []
  if (!isPossible || secrets.length === 0) return null
  return (
    <Field field="named" label={of === null ? t('secrets.choice') : t('secrets.choice.of', { what: of })} error={error}>
      {(given) => (
        <select {...given} value={chosen ?? ''} onChange={(event) => choose(event.target.value === '' ? null : event.target.value)}>
          <option value="">{t('secrets.choice.own')}</option>
          {secrets.map(({ name, title }) => (
            <option key={name} value={name}>
              {t('secrets.choice.shared', { name: visible(title ?? name) })}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}
