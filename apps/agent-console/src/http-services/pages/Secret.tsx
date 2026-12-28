/** The secret of a connection: its parts to fill in, or that one is kept. What was given once never comes back to a page. */
import type { ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { momentIn } from '../../ui/time.ts'
import type { SecretPart } from '../form.ts'
import { type FormWords, OF_SERVICE } from '../words.ts'
import { LongText, WHOLE_ROW } from './Fields.tsx'

/** Cells of the rows of a form. */
export function SecretFields({ parts, given, change, wrong, words = OF_SERVICE }: { parts: readonly SecretPart[]; words?: FormWords; given: Readonly<Record<string, string>>; change(name: string, value: string): void; wrong: ReadonlyMap<string, ReactNode> }) {
  const { t } = useTexts()
  return (
    <>
      {parts.map((part, index) => {
        const { label, hint } = words.part(part)
        const name = label ? t(label) : visible(part.name)
        const error = wrong.get(`secret.${part.name}`) ?? (index === 0 ? wrong.get('secret') : undefined) ?? null
        const value = given[part.name] ?? ''
        return (
          <div key={part.name} className={part.isLong ? WHOLE_ROW : 'min-w-0'}>
            <Field field={`secret.${part.name}`} label={part.isRequired ? t('connect.part.label', { part: name }) : t('connect.part.label.may', { part: name })} hint={hint ? t(hint) : undefined} error={error}>
              {(shared) =>
                part.isLong ? (
                  <LongText given={shared} value={value} set={(text) => change(part.name, text)} hasFile />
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
  const names = (parts ?? []).filter(({ isRequired }) => isRequired).map((part) => words.part(part).label).filter((label) => label !== null).map((label) => t(label))
  return (
    <div>
      <p className="mb-1 text-label font-medium">{t('connect.part.label', { part: names.length === 0 ? t('connect.secret') : new Intl.ListFormat(language).format(names) })}</p>
      <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border bg-paper ps-3 pe-1">
        <span>
          <span aria-hidden="true">••••••••</span>
          <span className="sr-only">{t('connect.secret.kept')}</span>
        </span>
        {replace && (
          <Button onClick={replace} aria-label={t('connect.secret.replace.of')}>
            {t('connect.secret.replace')}
          </Button>
        )}
      </div>
    </div>
  )
}

const DAY = 86_400_000
/** From then on somebody should do something. The Runtime tells the operators at about the same time. */
const SOON_DAYS = 14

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
