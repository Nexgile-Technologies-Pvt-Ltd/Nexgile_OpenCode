/** The card "How it signs in": the ways, what each one asks, and its secret. */
import { type ReactNode, useId } from 'react'
import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { canShowCertificate, CERTIFICATE, type Draft, fieldsOfWay, type Form, isShown, SHOWS_CERTIFICATE, waysOf, YES } from '../form.ts'
import { type FormWords, hintIn, labelIn, OF_SERVICE } from '../words.ts'
import { Fields, type FieldsProps, FormGrid } from './Fields.tsx'

export interface WayFieldsProps extends Pick<FieldsProps, 'change' | 'wrong' | 'words'> {
  form: Form
  draft: Draft
  /** Beside the fields of the way, such as the password beside the name. */
  secret: ReactNode
  /** What the certificate asks for that is shown besides. */
  certificate: ReactNode
  /** Above the fields: what somebody has to do over there first. */
  before?: ReactNode
  children: ReactNode
}

/** The name of a way, for whoever chooses one. */
export const nameOfWay = (t: Texts['t'], way: string, words: FormWords = OF_SERVICE): string => labelIn(t, words.way(way), way)

export function SignIn({ chooseWay, ...props }: WayFieldsProps & { chooseWay(way: string): void }) {
  const { t } = useTexts()
  const id = useId()
  const { form, draft, wrong, words } = props
  const ways = waysOf(form)
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-title">
        {t('connect.signIn')}
      </h2>
      {ways.length === 1 ? (
        <p data-field="way" className="font-medium">
          {nameOfWay(t, ways[0]!, words)}
        </p>
      ) : (
        <Segments label={t('connect.signIn')} field="way" options={ways.map((way) => ({ id: way, name: nameOfWay(t, way, words) }))} chosen={draft.way} onChoose={chooseWay} isWrong={wrong.has('way')} describedBy={`${id}-about`} />
      )}
      <WayFields {...props} id={`${id}-about`} />
    </section>
  )
}

/** What the chosen way asks for. `id`: of the sentence about it. */
export function WayFields({ form, draft, change, wrong, words = OF_SERVICE, secret, certificate, before, children, id }: WayFieldsProps & { id?: string }) {
  const { t } = useTexts()
  const hint = hintIn(t, words.way(draft.way))
  const error = wrong.get('way') ?? null
  return (
    <>
      <div id={id} className="text-label">
        {hint && <p className="max-w-prose text-secondary">{hint}</p>}
        {error !== null && <p className="mt-1 font-medium text-destructive">{error}</p>}
      </div>
      {before}
      <Fields key={draft.way} fields={fieldsOfWay(form, draft.way)} place={draft.way} draft={draft} change={change} wrong={wrong} words={words} beside={secret} />
      {draft.way !== CERTIFICATE && canShowCertificate(form) && (
        <Tick
          field={SHOWS_CERTIFICATE}
          label={labelIn(t, words.field(SHOWS_CERTIFICATE), SHOWS_CERTIFICATE)}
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
