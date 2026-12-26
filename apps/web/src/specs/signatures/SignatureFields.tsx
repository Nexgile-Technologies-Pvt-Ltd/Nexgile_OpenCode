/**
 * What an approval that is signed needs in the dialogs (SGN-11): in a policy, whether approvals are signed and which
 * meanings there are; when approving, the meaning that the person chooses. Several meanings are never chosen for them.
 */
import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { SIGNATURE_RULE_LIMITS, type SignatureRule } from '@nexgile/platform-client'
import { meaningsAgain, meaningsFault, type MeaningsFault } from './model'

const FAULT_KEYS: Record<MeaningsFault, string> = {
  none: 'specs.signatures.policy.faultNone',
  tooMany: 'specs.signatures.policy.faultTooMany',
  tooLong: 'specs.signatures.policy.faultTooLong',
  twice: 'specs.signatures.policy.faultTwice',
}

/** The setting of a policy; `meanings`: one in each line, null while approvals are not signed. */
export function SignaturePolicyFields({ meanings, onChange, allowed, busy }: { meanings: string | null; onChange(meanings: string | null): void; /** The kill switch `specs.signatures`: while off the setting can only be taken away. */ allowed: boolean; busy: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  // what was written last, for when the box is unticked and ticked again
  const last = useRef<string | null>(meanings)
  if (meanings !== null) last.current = meanings
  if (!allowed && meanings === null) return null
  const fault = meanings === null ? null : meaningsFault(meanings)
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" data-policy-signature={meanings === null ? 'off' : 'on'}>
      <legend className="mb-1 text-label-sm font-medium">{t('specs.signatures.policy.title')}</legend>
      <label className="flex items-start gap-2 text-label-sm">
        <input type="checkbox" className="mt-0.5 shrink-0" checked={meanings !== null} disabled={busy} aria-describedby={`${id}-about`} onChange={(event) => onChange(event.target.checked ? meaningsAgain(last.current, t) : null)} data-policy-sign="" />
        <span className="min-w-0">{t('specs.signatures.policy.sign')}</span>
      </label>
      <p id={`${id}-about`} className="text-label-sm text-foreground/70">{t(allowed ? 'specs.signatures.policy.about' : 'specs.signatures.policy.off')}</p>
      {meanings !== null && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-meanings`} className="text-label-sm font-medium">{t('specs.signatures.policy.meanings')}</label>
          <textarea
            id={`${id}-meanings`}
            rows={5}
            value={meanings}
            disabled={busy || !allowed}
            maxLength={SIGNATURE_RULE_LIMITS.meanings * (SIGNATURE_RULE_LIMITS.meaningChars + 20)}
            aria-invalid={fault ? true : undefined}
            aria-describedby={`${id}-hint`}
            onChange={(event) => onChange(event.target.value)}
            className={`w-full max-w-sm rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${fault ? 'border-destructive' : 'border-border'}`}
            data-policy-meanings=""
          />
          <p id={`${id}-hint`} className={`text-label-sm ${fault ? 'text-destructive' : 'text-foreground/70'}`} data-meanings-fault={fault ?? undefined}>
            {t(fault ? FAULT_KEYS[fault] : 'specs.signatures.policy.meaningsHint', { max: fault === 'tooLong' ? SIGNATURE_RULE_LIMITS.meaningChars : SIGNATURE_RULE_LIMITS.meanings })}
          </p>
        </div>
      )}
    </fieldset>
  )
}

/** What the signature means, chosen by whoever approves. */
export function MeaningField({ rule, value, onChange, touched, busy }: { rule: SignatureRule; value: string | null; onChange(meaning: string): void; touched: boolean; busy: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const missing = touched && value === null
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={`${id}-about`} data-sign-meanings={rule.meanings.length}>
      <legend className="mb-1 text-label-sm font-medium">{t('specs.signatures.approve.meaning')}</legend>
      {rule.meanings.map((meaning) => (
        <label key={meaning} className="flex items-start gap-2 text-label-sm">
          <input type="radio" name={`${id}-meaning`} className="mt-0.5 shrink-0" checked={meaning === value} disabled={busy} aria-invalid={missing ? true : undefined} onChange={() => onChange(meaning)} data-sign-meaning={meaning} />
          <span className="min-w-0 break-words" dir="auto">{meaning}</span>
        </label>
      ))}
      {missing && <p role="alert" className="text-label-sm text-destructive" data-sign-meaning-missing="">{t('specs.signatures.approve.meaningMissing')}</p>}
      <p id={`${id}-about`} className="text-label-sm text-foreground/70">{t('specs.signatures.approve.about')}</p>
    </fieldset>
  )
}

/** The meaning that counts: the only one there is, or the one chosen while the policy still offers it. */
export const meaningFor = (rule: SignatureRule | undefined, chosen: string | null): string | null => (!rule ? null : rule.meanings.length === 1 ? rule.meanings[0]! : chosen !== null && rule.meanings.includes(chosen) ? chosen : null)
