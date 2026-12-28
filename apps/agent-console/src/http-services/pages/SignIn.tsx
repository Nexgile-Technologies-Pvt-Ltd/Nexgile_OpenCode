/** The card "How it signs in": the ways, what each one asks, and its secret. */
import { type ReactNode, useId } from 'react'
import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Segments } from '../../ui/Segments.tsx'
import { CERTIFICATE, type Draft, fieldsOfWay, type Form, isShown, SHOWS_CERTIFICATE, waysOf, YES } from '../form.ts'
import { fieldWords, wayWords } from '../words.ts'
import { Fields, type FieldsProps, FormGrid, Tick } from './Fields.tsx'

export interface WayFieldsProps extends Pick<FieldsProps, 'change' | 'wrong'> {
  form: Form
  draft: Draft
  /** Beside the fields of the way, such as the password beside the name. */
  secret: ReactNode
  /** What the certificate asks for that is shown besides. */
  certificate: ReactNode
  children: ReactNode
}

/** The name of a way, for whoever chooses one. */
export function nameOfWay(t: Texts['t'], way: string): string {
  const { label } = wayWords(way)
  return label ? t(label) : visible(way)
}

export function SignIn({ chooseWay, ...props }: WayFieldsProps & { chooseWay(way: string): void }) {
  const { t } = useTexts()
  const id = useId()
  const { form, draft, wrong } = props
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-title">
        {t('connect.signIn')}
      </h2>
      <Segments label={t('connect.signIn')} field="way" options={waysOf(form).map((way) => ({ id: way, name: nameOfWay(t, way) }))} chosen={draft.way} onChoose={chooseWay} isWrong={wrong.has('way')} describedBy={`${id}-about`} />
      <WayFields {...props} id={`${id}-about`} />
    </section>
  )
}

/** What the chosen way asks for. `id`: of the sentence about it. */
export function WayFields({ form, draft, change, wrong, secret, certificate, children, id }: WayFieldsProps & { id?: string }) {
  const { t } = useTexts()
  const { hint } = wayWords(draft.way)
  const error = wrong.get('way') ?? null
  return (
    <>
      <div id={id} className="text-label">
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
    </>
  )
}
