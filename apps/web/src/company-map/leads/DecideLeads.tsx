/** Somebody decides which system leads for one field (ONE-5). What the program proposes stands beside the systems with its reason, and it decides nothing. */
import { useId, useState } from 'react'
import type { MapSystem, MapThingField } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useMapText } from '../../studio/ontology/map-text'
import { LABEL } from '../../studio/ontology/parts'
import { isGroup, isText, keepUnsent, unsentOf } from '../../studio/unsent'
import { CHIP } from '../Chips'
import { choiceNow, type LeadChoice, leadIn, nameIn, reasonWords, withLead } from './leads-words'

const isKept = (kept: unknown): kept is LeadChoice => isGroup(kept) && [kept.part, kept.from].every((one) => one === null || isText(one))

export interface DecideLeadsProps {
  /** Where the choice is kept until it is sent, for whoever has to sign in again meanwhile. */
  place: string
  field: MapThingField
  systems: readonly MapSystem[]
  /** What the entry says now, also when nobody has approved it. */
  content: Record<string, unknown>
  busy: boolean
  mayApprove: boolean
  onClose(): void
  /** False: it was not saved. */
  onDecide(content: Record<string, unknown>, approve: boolean): Promise<boolean>
}

export function DecideLeads({ place, field: { field, title, parts, state, proposal, kept: hidden = [] }, systems, content, busy, mayApprove, onClose, onDecide }: DecideLeadsProps) {
  const t = useMapText()
  const id = useId()
  const now = leadIn(content, field)
  const [kept, setKept] = useState<LeadChoice | null>(() => unsentOf(place, isKept))
  const choices = [...parts].sort((one, other) => systems.findIndex(({ part }) => part === one) - systems.findIndex(({ part }) => part === other))
  const [opened] = useState(now)
  // somebody else may have decided since: whoever is here hears it before they put their own choice in its place
  const { chosen, from, isOther } = choiceNow(kept, { opened, now, proposed: proposal?.part ?? null, parts })
  const choose = (part: string | null): void => { const next = { part, from }; setKept(next); keepUnsent(place, next) }
  const leave = (): void => { keepUnsent(place, null); onClose() }
  // whoever has to sign in again, or hears that it could not be saved, finds the choice when they come back
  const save = async (approve: boolean): Promise<void> => {
    keepUnsent(place, { part: chosen, from })
    if (await onDecide(withLead(content, field, chosen), approve)) keepUnsent(place, null)
  }
  const reasonOf = (part: string) => (proposal?.part === part ? proposal.reason : proposal?.but?.part === part ? proposal.but.reason : null)
  const isSame = chosen === now
  const choice = (part: string | null, name: string, means: string | null, chips: readonly string[], against: string | null = null) => (
    <label key={part ?? ''} className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 text-label-sm has-checked:border-accent has-checked:bg-fill-selected has-focus-visible:ring-2 has-focus-visible:ring-accent" data-lead-choice={part ?? ''}>
      <input type="radio" name={`${id}-part`} checked={chosen === part} disabled={busy} onChange={() => choose(part)} className="mt-0.5 size-4 shrink-0 accent-accent-solid" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span dir="auto" className="min-w-0 font-medium wrap-anywhere">{written(name)}</span>
          {chips.map((chip) => <span key={chip} className={`${CHIP} bg-sunken text-secondary`}>{chip}</span>)}
        </span>
        {means !== null && <span className="text-secondary">{means}</span>}
        {against !== null && <span data-lead-kept="">{against}</span>}
      </span>
    </label>
  )
  return (
    <SettingsDialog
      title={<span dir="auto" className="wrap-anywhere">{t('companyMap.leading.dialog.title', { field: written(title) })}</span>} description={t('companyMap.leading.dialog.what')} wide scrollBody name="map-leads" busy={busy}
      onClose={leave} onSubmit={() => { if (!isSame) void save(false) }}
      actions={(
        <>
          <SecondaryButton onClick={leave}>{t('common.cancel')}</SecondaryButton>
          {mayApprove && <SecondaryButton disabled={busy || isSame} onClick={() => void save(true)} data-lead-save="approve">{t('studio.map.change.saveApprove')}</SecondaryButton>}
          <PrimaryButton type="submit" disabled={busy || isSame} data-lead-save="draft">{t('companyMap.write.save')}</PrimaryButton>
        </>
      )}
    >
      {isOther && (
        <p role="status" className="rounded-lg bg-sunken px-3 py-2 text-label-sm wrap-anywhere" data-lead-other="">
          {now === null ? t('companyMap.leading.dialog.otherBack') : t('companyMap.leading.dialog.other', { system: written(nameIn(systems, now)) })}
          {!isSame && ` ${t('companyMap.leading.dialog.otherSave')}`}
        </p>
      )}
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className={`${LABEL} mb-1`}>{t('companyMap.leading.dialog.choose')}</legend>
        {choices.map((part) => {
          const reason = reasonOf(part)
          return choice(part, nameIn(systems, part), reason && reasonWords(t, reason), [
            ...(state === 'decided' && part === parts[0] ? [t('companyMap.leading.dialog.now')] : []),
            ...(proposal?.part === part ? [t('companyMap.leading.dialog.proposed')] : []),
          ], hidden.includes(part) ? t('companyMap.leading.dialog.kept') : null)
        })}
        {choice(null, t('companyMap.leading.dialog.nobody'), t('companyMap.leading.dialog.nobodyMeans'), [])}
      </fieldset>
      <p className="text-label-sm text-secondary">{t(mayApprove ? 'companyMap.write.thenAlone' : 'companyMap.write.then')}</p>
    </SettingsDialog>
  )
}
