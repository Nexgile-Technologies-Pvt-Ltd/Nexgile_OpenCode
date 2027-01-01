/** How it stands with a control, in the seven words of the assessor's framework, with the reason (GRD-3). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RULE_CONTROL_STATES, type RuleControlState, RULE_EVIDENCE_GRADES, type RuleEvidenceGrade, hasEvidence, needsReason, STUDIO_RULE_PAPERS_LIMITS, type StudioControlStateChange, StudioRulePapersConflict } from '@nexgile/platform-client'
import { detailsOf } from '../../../shell/errors'
import { FIELD, LABEL } from '../../release/parts'
import { useUnsentFields } from '../../unsent'
import { ChangeDialog, Choice } from '../parts'
import type { Line } from './model'
import type { Steps } from './PapersPage'
import { papersProblem } from './words'

export function StateDialog({ line: { id, title, said }, client, orgId, set, onChanged, onMoved, onClose }: Steps & { line: Line; onClose(): void }) {
  const { t } = useTranslation()
  const name = useId()
  const [state, setState] = useState<RuleControlState | null>(said?.state ?? null)
  const [evidence, setEvidence] = useState<RuleEvidenceGrade | null>(said?.evidence ?? null)
  // the change that the person saw. After a refusal it is the one that the dialog has just named
  const [seen, setSeen] = useState(said?.revision ?? null)
  const { fields, type, forget } = useUnsentFields(`rules.papers.${orgId}.${id}`, { reason: said?.reason ?? '' })
  const [isTouched, setTouched] = useState(false)
  const reason = fields.reason.trim()
  const isMissing = isTouched && state !== null && needsReason(state) && reason === ''
  return (
    <ChangeDialog<StudioControlStateChange>
      name="papers-state" title={t('studio.contentRules.papers.stateTitle', { point: id })} about={<p>{title}</p>} press={t('common.save')} problemOf={papersProblem} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        return state === null || (needsReason(state) && reason === '') ? null : { state, evidence: hasEvidence(state) ? evidence : null, reason, seen }
      }}
      save={async (body) => {
        try {
          await client.call('studio.rulePapers.setState', { params: { orgId, set, point: id }, body })
        } catch (error) {
          const { data } = StudioRulePapersConflict.safeParse(detailsOf(error))
          if (data?.state !== undefined) {
            setSeen(data.state?.revision ?? null)
            onMoved()
          }
          throw error
        }
        onChanged(null)
      }}
    >
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className={`${LABEL} mb-1`}>{t('studio.contentRules.papers.stateLabel')}</legend>
        {RULE_CONTROL_STATES.map((one) => (
          <label key={one} className="flex min-h-9 min-w-0 cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-accent max-md:min-h-11">
            <input type="radio" name={name} checked={state === one} onChange={() => setState(one)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" data-state-choice={one} />
            <span className="min-w-0 wrap-anywhere"><span className="font-medium">{t(`studio.contentRules.papers.state.${one}`)}</span><span className="block text-secondary">{t(`studio.contentRules.papers.state.${one}.is`)}</span></span>
          </label>
        ))}
        {isTouched && state === null && <p role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.papers.stateMissing')}</p>}
      </fieldset>
      {state !== null && hasEvidence(state) && (
        <Choice<RuleEvidenceGrade | 'none'>
          name="papers-evidence" label={t('studio.contentRules.papers.evidence')} value={evidence ?? 'none'} onChange={(one) => setEvidence(one === 'none' ? null : one)}
          options={[['none', t('studio.contentRules.papers.evidence.none')], ...RULE_EVIDENCE_GRADES.map((one) => [one, t('studio.contentRules.papers.evidence.line', { grade: t(`studio.contentRules.papers.evidence.${one}`), is: t(`studio.contentRules.papers.evidence.${one}.is`) })] as const)]}
        />
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${name}-reason`} className={LABEL}>{t('studio.contentRules.papers.reason')}</label>
        <p id={`${name}-hint`} className="text-label-sm text-secondary">{t('studio.contentRules.papers.reasonHint')}</p>
        <textarea
          id={`${name}-reason`} rows={4} dir="auto" value={fields.reason} maxLength={STUDIO_RULE_PAPERS_LIMITS.reason} aria-invalid={isMissing || undefined} aria-describedby={`${name}-hint${isMissing ? ` ${name}-missing` : ''}`}
          onChange={(event) => type('reason', event.target.value)} className={`${FIELD} w-full py-1.5`} data-state-reason=""
        />
        {isMissing && <p id={`${name}-missing`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.papers.reasonMissing')}</p>}
      </div>
    </ChangeDialog>
  )
}
