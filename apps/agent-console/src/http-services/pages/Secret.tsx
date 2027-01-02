/** The secret of a connection: its parts to fill in, or that one is kept. What was given once never comes back to a page. */
import type { ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import { SOON_DAYS } from '../../connections/state.ts'
import type { Typed } from '../../connections/typed.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { dayOf, momentIn } from '../../ui/time.ts'
import type { SecretPart } from '../form.ts'
import { type FormWords, hintIn, labelIn, OF_SERVICE } from '../words.ts'
import { LongText, WHOLE_ROW } from './Fields.tsx'

/** Cells of the rows of a form. `isEachByItself`: somebody can give one today and another tomorrow, and each of them is needed. */
export function SecretFields({ parts, given, change, wrong, words = OF_SERVICE, isEachByItself = false }: { parts: readonly SecretPart[]; words?: FormWords; isEachByItself?: boolean; given: Readonly<Record<string, string>>; change(name: string, value: string): void; wrong: ReadonlyMap<string, ReactNode> }) {
  const { t } = useTexts()
  return (
    <>
      {parts.map((part, index) => {
        const said = words.part(part)
        const [name, hint] = [labelIn(t, said, part.name), hintIn(t, said)]
        const error = wrong.get(`secret.${part.name}`) ?? (index === 0 ? wrong.get('secret') : undefined) ?? null
        const value = given[part.name] ?? ''
        return (
          <div key={part.name} className={part.isLong ? WHOLE_ROW : 'min-w-0'}>
            <Field field={`secret.${part.name}`} label={part.isRequired || isEachByItself ? t('connect.part.label', { part: name }) : t('connect.part.label.may', { part: name })} hint={hint} error={error}>
              {(shared) =>
                part.isLong ? (
                  <LongText given={shared} value={value} set={(text) => change(part.name, text)} hasFile isSecret />
                ) : (
                  <input {...shared} type="password" autoComplete="new-password" spellCheck={false} maxLength={10_000} value={value} onChange={(event) => change(part.name, event.target.value)} />
                )
              }
            </Field>
          </div>
        )
      })}
    </>
  )
}

/** It is there. The dots are as many for every secret. */
export function Kept({ parts, replace, words = OF_SERVICE }: { parts: readonly SecretPart[] | null; replace: (() => void) | null; words?: FormWords }) {
  const { t, language } = useTexts()
  const names = (parts ?? []).filter(({ isRequired }) => isRequired).map((part) => labelIn(t, words.part(part), part.name))
  return (
    <div>
      <p className="mb-1 text-label font-medium">{t('connect.part.label', { part: names.length === 0 ? t('connect.secret') : new Intl.ListFormat(language).format(names) })}</p>
      {/* as high as the field beside it, with the button at its end */}
      <div className="flex min-h-9 items-center justify-between gap-3 rounded-lg border border-subtle bg-paper ps-3 pointer-coarse:min-h-11">
        <span>
          <span aria-hidden="true">••••••••</span>
          <span className="sr-only">{t('connect.secret.kept')}</span>
        </span>
        {replace && (
          <Button onClick={replace} className="-my-px -me-px" aria-label={t('connect.secret.replace.of')}>
            {t('connect.secret.replace')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** For so many days the secret of before goes on beside the new one. */
const GO_ON: ReadonlyArray<Typed['goesOn']> = ['0', '1', '7', '30']

interface NewSecretTimesProps {
  endsOn: string
  setEndsOn(day: string): void
  error: ReactNode
  /** Null: the one of before ends with the new one, because the system takes only one, or there is none. */
  goesOn: Typed['goesOn'] | null
  setGoesOn(days: Typed['goesOn']): void
  /** When the one of before is used. */
  goesOnHint?: TextKey
  timeZone: string | undefined
}

/** Beside a new secret: when it ends, and how long the one of before still holds. */
export function NewSecretTimes({ endsOn, setEndsOn, error, goesOn, setGoesOn, goesOnHint = 'connect.secret.goesOn.hint', timeZone }: NewSecretTimesProps) {
  const { t } = useTexts()
  const today = dayOf(useNow(60_000), timeZone)
  return (
    <>
      <Field field="endsAt" label={t('connect.secret.endsOn')} hint={t('connect.secret.endsOn.hint')} error={error}>
        {(shared) => <input {...shared} type="date" min={today} value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />}
      </Field>
      {goesOn !== null && (
        <Field field="oldUntil" label={t('connect.secret.goesOn')} hint={t(goesOnHint)} error={null}>
          {(shared) => (
            <select {...shared} value={goesOn} onChange={(event) => setGoesOn(GO_ON.find((one) => one === event.target.value)!)}>
              {GO_ON.map((days) => (
                <option key={days} value={days}>
                  {days === '0' ? t('connect.secret.goesOn.not') : t('connect.secret.goesOn.days', { count: Number(days) })}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </>
  )
}

const DAY = 86_400_000

/** With which certificate it signs in, and until when that holds. */
export function CertificateLine({ certificate, certificateProblem: problem, timeZone }: Pick<Answer<'connections.get'>, 'certificate' | 'certificateProblem' | 'timeZone'>) {
  const { t, language } = useTexts()
  const now = useNow()
  if (problem !== null) {
    return (
      <Notice kind="bad" title={t('connect.certificate.unknown')}>
        <p lang="en" className="wrap-anywhere">
          {visible(problem)}
        </p>
      </Notice>
    )
  }
  if (certificate === null) return null
  const until = Date.parse(certificate.until)
  const days = Math.floor((until - now) / DAY)
  const at = momentIn(language, until, timeZone)
  const name = visible(certificate.name ?? t('connect.certificate.noName'))
  return (
    <p className="text-label wrap-anywhere">
      {certificate.issuer === null ? t('connect.certificate', { name, at }) : t('connect.certificate.from', { name, at, issuer: visible(certificate.issuer) })}{' '}
      {until <= now ? <Pill tone="bad">{t('connect.certificate.ended')}</Pill> : days < SOON_DAYS && <Pill tone="bad">{days === 0 ? t('connect.certificate.today') : t('connect.certificate.soon', { count: days })}</Pill>}
    </p>
  )
}
