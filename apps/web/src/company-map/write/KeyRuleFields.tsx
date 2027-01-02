/**
 * How the key of one source becomes the key that all sources share (CMP-4): `C-004711` is `4711`. Closed it is the sentence about it; open it is one
 * field for each step, in the order in which they are done, and a key to try it with.
 */
import { useId, useState } from 'react'
import type { Json } from '@nexgile/agent-spec/expr'
import { keyMaker } from '@nexgile/agent-spec/key-rules'
import { KEY_ONLY, type KeyRule } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { UNREADABLE } from '@nexgile/ui/typed-number'
import { useInSight, useNumberWords } from '../../shell/NumberInput'
import { keyRule } from '../../studio/changes/values'
import { speakerOf } from '../../studio/changes/phrase'
import { useMapText } from '../../studio/ontology/map-text'
import { INPUT, Labelled, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'

const PIECES = [['strip', 'strip'], ['strip_end', 'strip_end'], ['after', 'key_rule_after'], ['before', 'key_rule_before']] as const
const SUMMARY = 'w-fit max-w-full cursor-pointer rounded-sm text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** What has no field here. It stays as it is, and can be changed as text. */
const ELSEWHERE = ['values', 'by_field'] as const

export interface KeyRuleFieldsProps {
  rule: Fields
  /** The key takes several fields, so something stands between them. */
  isJoined: boolean
  /** What stands before the rule, where there are two of them. */
  label?: string
  disabled: boolean
  onChange(rule: Record<string, unknown>): void
}

export function KeyRuleFields({ rule, isJoined, label, disabled, onChange }: KeyRuleFieldsProps) {
  const t = useMapText()
  const id = useId()
  const [sample, setSample] = useState('')
  const { zeros, only, capitals, join } = rule
  const set = (name: string, value: unknown) => onChange(withField(rule, name, value))
  // whoever empties the field has still to say how long it is
  const length = useNumberWords({ value: typeof zeros === 'number' ? zeros : undefined, onChange: (to) => set('zeros', to === undefined || to === UNREADABLE ? '' : to), isWhole: true, least: 2, most: 64 })
  useInSight(length.said, `${id}-length`)
  const isFilled = zeros !== undefined && zeros !== 'none'
  const made = sample.trim() === '' ? undefined : keyMaker(rule as KeyRule)(sample)
  return (
    <details className="min-w-0" data-key-rule="">
      <summary className={SUMMARY}><span className="font-medium text-accent">{label ?? t('companyMap.write.key.title')}</span> <span className="text-secondary wrap-anywhere">{written(keyRule(rule as Json, speakerOf(t, 'action')))}</span></summary>
      <div className="mt-3 flex min-w-0 flex-col gap-4 border-s-2 border-border ps-3">
        <label className="flex w-fit items-center gap-2 text-label-sm"><input type="checkbox" checked={capitals === true} disabled={disabled} onChange={({ target }) => set('capitals', target.checked || undefined)} className="size-4 accent-accent" data-key-step="capitals" />{t('companyMap.write.key.capitals')}</label>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          {PIECES.map(([name, label]) => (
            <Labelled key={name} label={t(`studio.form.label.${label}`)}>
              {(ids) => <input {...ids} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={name === 'strip' || name === 'strip_end' ? 64 : 1} value={textOf(rule[name])} disabled={disabled} onChange={({ target }) => set(name, target.value || undefined)} className={`${INPUT} font-mono text-label-sm`} data-key-step={name} />}
            </Labelled>
          ))}
          <Labelled label={t('companyMap.write.key.signs')}>
            {(ids) => (
              <select {...ids} value={textOf(only)} disabled={disabled} onChange={({ target }) => set('only', target.value || undefined)} className={INPUT} data-key-step="only">
                <option value="">{t('companyMap.write.key.everything')}</option>
                {KEY_ONLY.map((one) => <option key={one} value={one}>{t(`studio.form.choice.only_${one}`)}</option>)}
              </select>
            )}
          </Labelled>
          <div className="flex min-w-0 items-end gap-2">
            <div className="min-w-0 flex-1">
              <Labelled label={t('studio.form.label.zeros')}>
                {(ids) => (
                  <select {...ids} value={zeros === undefined ? '' : zeros === 'none' ? 'none' : 'to'} disabled={disabled} onChange={({ target }) => set('zeros', target.value === '' ? undefined : target.value === 'none' ? 'none' : 10)} className={INPUT} data-key-step="zeros">
                    <option value="">{t('companyMap.write.key.zerosStay')}</option>
                    <option value="none">{t('companyMap.write.key.zerosOff')}</option>
                    <option value="to">{t('companyMap.write.key.zerosTo')}</option>
                  </select>
                )}
              </Labelled>
            </div>
            {isFilled && <input {...length.input} aria-label={t('companyMap.write.key.length')} aria-describedby={length.said ? `${id}-length` : undefined} disabled={disabled} className={`${INPUT} max-w-20`} data-key-step="length" />}
          </div>
          <p id={`${id}-length`} role="alert" className="text-label-sm text-destructive wrap-anywhere empty:hidden">{isFilled && length.said}</p>
          {isJoined && (
            <Labelled label={t('studio.form.label.join')}>
              {(ids) => <input {...ids} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={64} value={textOf(join)} disabled={disabled} onChange={({ target }) => set('join', target.value || undefined)} className={`${INPUT} font-mono text-label-sm`} data-key-step="join" />}
            </Labelled>
          )}
        </div>
        {ELSEWHERE.some((name) => rule[name] !== undefined) && <p className="text-label-sm text-secondary">{t('companyMap.write.key.more')}</p>}
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-try`} className="text-label-sm font-medium">{t('companyMap.write.key.try')}</label>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <input id={`${id}-try`} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={200} value={sample} disabled={disabled} onChange={({ target }) => setSample(target.value)} className={`${INPUT} max-w-56 font-mono text-label-sm`} data-key-try="" />
            <output htmlFor={`${id}-try`} className="text-label-sm wrap-anywhere" data-key-made={made ?? ''}>{made === undefined ? '' : made === null ? t('companyMap.write.key.nothing') : t('companyMap.write.key.becomes', { key: written(made) })}</output>
          </div>
        </div>
      </div>
    </details>
  )
}
