/** The card "How it signs in": the ways, what each one asks, and its secret. */
import { type ReactNode, useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Segments } from '../../ui/Segments.tsx'
import { CERTIFICATE, type Draft, fieldsOfWay, type Form, isShown, SHOWS_CERTIFICATE, waysOf, YES } from '../form.ts'
import { fieldWords, wayWords } from '../words.ts'
import { Fields, type FieldsProps, FormGrid, Tick } from './Fields.tsx'

export interface SignInProps extends Pick<FieldsProps, 'change' | 'wrong'> {
  form: Form
  draft: Draft
  chooseWay(way: string): void
  /** Beside the fields of the way, such as the password beside the name. */
  secret: ReactNode
  /** What the certificate asks for that is shown besides. */
  certificate: ReactNode
  children: ReactNode
}

export function SignIn({ form, draft, chooseWay, change, wrong, secret, certificate, children }: SignInProps) {
  const { t } = useTexts()
  const id = useId()
  const { hint } = wayWords(draft.way)
  const error = wrong.get('way') ?? null
  const options = waysOf(form).map((way) => {
    const { label } = wayWords(way)
    return { id: way, name: label ? t(label) : visible(way) }
  })
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-title">
        {t('connect.signIn')}
      </h2>
      <Segments label={t('connect.signIn')} field="way" options={options} chosen={draft.way} onChoose={chooseWay} isWrong={error !== null} describedBy={`${id}-about`} />
      <div id={`${id}-about`} className="text-label">
        {hint && <p className="max-w-prose text-secondary">{t(hint)}</p>}
        {error !== null && <p className="mt-1 font-medium text-destructive">{error}</p>}
      </div>
      <Fields key={draft.way} fields={fieldsOfWay(form, draft.way)} place={draft.way} draft={draft} change={change} wrong={wrong} beside={secret} />
      {draft.way !== CERTIFICATE && (
        <Tick
          field={SHOWS_CERTIFICATE}
          label={t(fieldWords(SHOWS_CERTIFICATE).label!)}
          hint={undefined}
          error={wrong.get(SHOWS_CERTIFICATE) ?? null}
          isOn={isShown(draft, SHOWS_CERTIFICATE)}
          set={(isOn) => change(SHOWS_CERTIFICATE, { values: { ...draft.values, [SHOWS_CERTIFICATE]: isOn ? YES : '' } })}
        />
      )}
      {certificate && <FormGrid>{certificate}</FormGrid>}
      {children}
    </section>
  )
}
