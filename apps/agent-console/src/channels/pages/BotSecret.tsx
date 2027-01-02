/** A secret of a bot: that it is kept, or a field for it. What was given once never comes back to a page. */
import type { ReactNode } from 'react'
import { LongText } from '../../http-services/pages/Fields.tsx'
import { useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { dateIn, momentIn } from '../../ui/time.ts'
import type { HeldSecret, SecretField } from '../form.ts'

interface BotSecretProps {
  field: SecretField
  secret: HeldSecret
  mayGive: boolean
  /** Somebody gives it, or another one in the place of the one that is kept. */
  isOpen: boolean
  value: string
  error: ReactNode
  timeZone: string
  change(value: string): void
  open(isOpen: boolean): void
  /** Which secret of the area the bot uses, or how it can use one. */
  sharing: ReactNode
  /** In place of the field: one of the area is chosen for it. */
  isChosen: boolean
  /** Of a new bot: the choice between one of its own and one of the area. */
  choice: ReactNode
}

export function BotSecret({ field: { name, label, hint, isLong, isNeeded }, secret, mayGive, isOpen, value, error, timeZone, change, open, sharing, isChosen, choice }: BotSecretProps) {
  const { t, language } = useTexts()
  const { state, named, changedAt, changedBy, until } = secret
  const words = t(label)
  if (state === 'elsewhere' || (named !== null && !isOpen) || (!mayGive && state === 'missing')) {
    return (
      <div>
        <h3 className="mb-1 text-label font-medium">{words}</h3>
        {named !== null ? sharing : <p className="text-label wrap-anywhere">{t(state === 'elsewhere' ? 'connect.secret.elsewhere' : 'channels.secret.none')}</p>}
        <Until until={until} timeZone={timeZone} />
      </div>
    )
  }
  if (!isOpen && (state === 'kept' || !isNeeded)) {
    const isKept = state === 'kept'
    return (
      <div>
        <h3 className="mb-1 text-label font-medium">{words}</h3>
        {!isKept && hint && <p className="mb-1 text-label text-secondary">{t(hint)}</p>}
        <div className="flex min-h-11 items-center justify-between gap-x-3 rounded-lg border bg-paper ps-3 pe-1">
          <p className="min-w-0 py-1 text-label break-words">
            {isKept ? (
              <>
                <span aria-hidden="true">•••••••• </span>
                <span className="sr-only">{t('connect.secret.kept')} </span>
                {changedAt !== null && t('channels.secret.set', { at: dateIn(language, Date.parse(changedAt), timeZone), who: visible(changedBy?.name ?? '') })}
              </>
            ) : (
              t('channels.secret.none')
            )}
          </p>
          {mayGive && (
            <Button className="shrink-0" aria-label={t(isKept ? 'channels.secret.replace.of' : 'channels.secret.give.of', { secret: words })} onClick={() => open(true)}>
              {t(isKept ? 'connect.secret.replace' : 'channels.secret.give')}
            </Button>
          )}
        </div>
        <Until until={until} timeZone={timeZone} />
        {sharing && <div className="mt-2">{sharing}</div>}
      </div>
    )
  }
  return (
    <div className="space-y-2">
      {choice}
      {!isChosen && (
        <Field field={`secret.${name}`} label={t('connect.part.label', { part: words })} hint={hint && t(hint)} error={error}>
          {(shared) => (isLong ? <LongText given={shared} value={value} set={change} hasFile isSecret /> : <input {...shared} type="password" autoComplete="new-password" spellCheck={false} maxLength={10_000} value={value} onChange={(event) => change(event.target.value)} />)}
        </Field>
      )}
      {(state === 'kept' || named !== null || !isNeeded) && (
        <Button onClick={() => open(false)}>
          {t(state === 'kept' || named !== null ? 'connect.secret.keep' : 'channels.secret.without')}
        </Button>
      )}
    </div>
  )
}

const DAY = 86_400_000
/** From then on somebody should do something. */
const SOON_DAYS = 30

function Until({ until, timeZone }: { until: string | null; timeZone: string }) {
  const { t, language } = useTexts()
  const now = useNow()
  if (until === null) return null
  const ends = Date.parse(until)
  const days = Math.floor((ends - now) / DAY)
  return (
    <p className="mt-1 text-label text-secondary">
      {t('channels.certificate.until', { at: momentIn(language, ends, timeZone) })}{' '}
      {ends <= now ? <Pill tone="bad">{t('connect.certificate.ended')}</Pill> : days < SOON_DAYS && <Pill tone="bad">{days === 0 ? t('connect.certificate.today') : t('connect.certificate.soon', { count: days })}</Pill>}
    </p>
  )
}
