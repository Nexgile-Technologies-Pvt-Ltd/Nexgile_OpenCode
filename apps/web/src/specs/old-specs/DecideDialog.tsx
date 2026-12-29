/** OLD-4: what a person says of some differences together: the code is right, the handbook is right, or somebody who knows it is asked. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OLD_SPEC_DIFFERENCE_LIMITS, type OldSpecDecided, type OldSpecOutcome } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_AREA } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useAnswered, type AlikeOfPoint } from '../open-points/AlikePoints'
import { useSendOf } from '../hooks/use-send'
import { describedBy, Field } from '../parity/parts'
import { checkProblem } from '../rule-checks/model'
import { PEOPLE_SELECT, PersonOptions } from '../rule-checks/people-parts'
import { useAreas } from '../rule-checks/useAreas'
import { differencesProblem, reasonFault } from './differences-model'
import type { PlanParams } from './useDifferences'

const TITLE_KEYS = { code: 'specs.oldSpecs.difference.decide.titleCode', handbook: 'specs.oldSpecs.difference.decide.titleHandbook', expert: 'specs.oldSpecs.difference.decide.titleExpert' } as const satisfies Record<OldSpecOutcome, string>
const TEXT_KEYS = { code: 'specs.oldSpecs.difference.decide.textCode', handbook: 'specs.oldSpecs.difference.decide.textHandbook', expert: 'specs.oldSpecs.difference.decide.textExpert' } as const satisfies Record<OldSpecOutcome, string>

export interface DecideDialogProps {
  client: Pick<SpecsClient, 'call'>
  params: PlanParams
  outcome: OldSpecOutcome
  /** The differences that are chosen. */
  chosen: readonly string[]
  /** Those that cannot be decided with the others are not chosen any more. */
  onLeaveOut(differences: readonly string[]): void
  onClose(): void
  onStale(): void
  onDecided(answer: OldSpecDecided, expert: string | null): void
  /** On the page of the open point of one difference: the other points about the same sentence, which the answer can go to as well. */
  alike?: AlikeOfPoint | undefined
  /** Of an answer that is taken over from another point. */
  startReason?: string | undefined
}

export function DecideDialog({ client, params, outcome, chosen, onLeaveOut, onClose, onStale, onDecided, alike, startReason = '' }: DecideDialogProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const { busy, problem, send } = useSendOf(differencesProblem, onStale)
  const [reason, setReason] = useState(startReason)
  const [personId, setPersonId] = useState('')
  const [touched, setTouched] = useState(false)
  const areas = useAreas(client, params.orgId, params.projectId, outcome === 'expert')
  const people = areas.state.status === 'ready' ? areas.state.data.people : []
  const fault = outcome === 'expert' ? (personId === '' ? 'missing' : null) : reasonFault(reason)
  const shown = !touched || fault === null ? null : outcome === 'expert' ? t('specs.oldSpecs.difference.decide.noPerson') : t(fault === 'missing' ? 'specs.oldSpecs.difference.decide.noReason' : 'specs.oldSpecs.difference.decide.longReason', { max: formatNumber(OLD_SPEC_DIFFERENCE_LIMITS.reasonChars, { locale }) })
  const refused = (problem?.differences ?? []).filter((d) => chosen.includes(d))
  const too = useAnswered(outcome === 'expert' ? undefined : alike, () => (outcome === 'code' ? 'stays' : 'right'), busy)
  const submit = () => {
    setTouched(true)
    if (fault) return void document.getElementById(id)?.focus()
    const differences = [...chosen]
    void send(async () => {
      const answer = await client.call('specs.oldSpecs.decide', { params, body: outcome === 'expert' ? { outcome, differences, personId } : { outcome, differences, reason: reason.trim(), ...(too.also.also ? { points: too.also.also } : {}) } })
      onDecided(answer, outcome === 'expert' ? (people.find((p) => p.id === personId)?.name ?? null) : null)
    })
  }
  return (
    <SettingsDialog
      name="old-difference-decide"
      title={t(TITLE_KEYS[outcome], n(chosen.length))}
      description={<p>{t(TEXT_KEYS[outcome], n(chosen.length))}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || chosen.length === 0} aria-disabled={busy || chosen.length === 0} data-old-difference-save={chosen.length}>
            {busy ? t('specs.oldSpecs.difference.decide.busy') : outcome === 'expert' ? t('specs.oldSpecs.difference.decide.ask') : too.submit(t('specs.oldSpecs.difference.decide.save'))}
          </PrimaryButton>
        </>
      }
    >
      {outcome === 'expert' ? (
        areas.state.status === 'loading' ? (
          <SkeletonRows rows={1} label={t('specs.ruleChecks.send.loading')} />
        ) : areas.state.status === 'error' ? (
          <SpecsProblemNotice problem={checkProblem(areas.state.error)} onRetry={areas.reload} />
        ) : (
          <Field id={id} label={t('specs.oldSpecs.difference.decide.person')} fault={shown}>
            <select id={id} className={PEOPLE_SELECT} value={personId} disabled={busy} onChange={(event) => setPersonId(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(id, false, shown !== null)} data-old-difference-person="">
              <option value="" disabled>{t('specs.ruleChecks.passOn.choose')}</option>
              <PersonOptions people={people} />
            </select>
          </Field>
        )
      ) : (
        <Field id={id} label={t('specs.oldSpecs.difference.decide.reason')} hint={t(outcome === 'code' ? 'specs.oldSpecs.difference.decide.hintCode' : 'specs.oldSpecs.difference.decide.hintHandbook')} fault={shown}>
          <textarea id={id} rows={3} className={SPECS_AREA} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(id, true, shown !== null)} />
        </Field>
      )}
      {too.fields}
      <SpecsProblemNotice problem={problem} />
      {refused.length > 0 && refused.length < chosen.length && (
        <SecondaryButton className="self-start" disabled={busy} onClick={() => onLeaveOut(refused)} data-old-difference-leave-out={refused.length}>{t('specs.oldSpecs.difference.decide.leaveOut', n(refused.length))}</SecondaryButton>
      )}
    </SettingsDialog>
  )
}
