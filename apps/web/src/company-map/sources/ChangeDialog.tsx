/** What people say of a source (CMP-3): its name, a sentence, who is responsible, and who sees it where only a Runtime reaches it. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { COMPANY_SOURCE_AUDIENCES, COMPANY_SOURCE_LIMITS as L, type CompanySource, type CompanySourceAudience, type CompanySourcePatch } from '@nexgile/platform-client'
import { Refused } from '../../cloud/data/parts'
import { isTooMany, nameOf, PeopleChoice, stillThere, useAskers } from '../../cloud/data/PeopleChoice'
import { dataSettingsPath } from '../../cloud/data/paths'
import { Labelled, saidOf } from '../../cloud/Labelled'
import { FIELD, LINK } from '../../cloud/looks'
import { useStep } from '../../cloud/use-step'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { useUnsaved } from '../../specs/hooks/useUnsaved'
import { sourceProblem } from './words'

const sameSet = (some: readonly string[], others: readonly string[]): boolean => some.length === others.length && some.every((one) => others.includes(one))

export function ChangeDialog({ source, onClose, onSave }: { source: CompanySource; onClose(): void; onSave(body: Omit<CompanySourcePatch, 'expectedVersion'>): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId, slug, personal } = useCurrentOrg()
  const isOfCowork = source.audience === 'cowork'
  const database = source.ways.find(({ connectionId }) => connectionId !== null)?.connectionId ?? null
  const before = source.people.flatMap(({ id: person }) => person ?? [])
  const [name, setName] = useState(source.name)
  const [about, setAbout] = useState(source.about)
  const [responsible, setResponsible] = useState(source.owner?.id ?? '')
  const [of, setOf] = useState<CompanySourceAudience>(source.audience === 'cowork' ? 'managers' : source.audience)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(before))
  const [isEmpty, setEmpty] = useState(false)
  const { busy, error, run, clear } = useStep()
  const members = useAskers(personal ? null : orgId)
  const people = of === 'people' ? stillThere(members.value, chosen) : []
  const changes: Omit<CompanySourcePatch, 'expectedVersion'> = {
    ...(name.trim() !== source.name && { name: name.trim() }),
    ...(about.trim() !== source.about && { about: about.trim() }),
    ...(responsible !== (source.owner?.id ?? '') && { ownerId: responsible === '' ? null : responsible }),
    ...(!isOfCowork && (of !== source.audience || (of === 'people' && !sameSet(people, before))) && { audience: { of, people } }),
  }
  const isDirty = Object.keys(changes).length > 0
  useUnsaved(isDirty, 'companyMap.sources.change.leaving')
  const isWaiting = of === 'people' && !members.value
  const { wrong } = error === null ? {} as ReturnType<typeof sourceProblem> : sourceProblem(error)
  const problem = isEmpty ? t('companyMap.sources.change.nameMissing') : wrong?.name ? t(wrong.name) : null
  // somebody who may not ask databases any more, or is gone, is still said to be responsible until somebody else is
  const isKnown = responsible === '' || (members.value ?? []).some(({ userId }) => userId === responsible)
  const typed = <T,>(set: (value: T) => void) => (value: T) => { clear(); setEmpty(false); set(value) }
  return (
    <SettingsDialog
      name="change-source" wide="lg" scrollBody busy={busy} title={t('companyMap.sources.change.title')} onClose={onClose}
      onSubmit={() => {
        if (name.trim() === '') return setEmpty(true)
        if (isWaiting || isTooMany(people)) return
        if (!isDirty) return onClose()
        run(async () => { await onSave(changes); onClose() })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || isWaiting || isTooMany(people)} data-save="">{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton></>}
    >
      <Labelled id={`${id}-name`} label={t('companyMap.sources.change.name')} hint={t('companyMap.sources.change.nameHint')} problem={problem}>
        <input {...saidOf(`${id}-name`, true, problem)} value={name} disabled={busy} maxLength={L.nameChars} dir="auto" autoComplete="off" onChange={({ target }) => typed(setName)(target.value)} className={`${FIELD} h-9 w-full max-sm:h-11`} data-source-name="" />
      </Labelled>
      <Labelled id={`${id}-about`} label={t('companyMap.sources.change.about')} hint={t('companyMap.sources.change.aboutHint')}>
        <input {...saidOf(`${id}-about`, true, null)} value={about} disabled={busy} maxLength={L.aboutChars} dir="auto" autoComplete="off" onChange={({ target }) => typed(setAbout)(target.value)} className={`${FIELD} h-9 w-full max-sm:h-11`} data-source-about="" />
      </Labelled>
      {!personal && (
        <Labelled id={`${id}-who`} label={t('companyMap.sources.facts.responsible')} hint={t('companyMap.sources.change.responsibleHint')}>
          <select {...saidOf(`${id}-who`, true, null)} value={responsible} disabled={busy || !members.value} onChange={({ target }) => typed(setResponsible)(target.value)} className={`${FIELD} h-9 w-full max-sm:h-11`} data-source-responsible="">
            <option value="">{t('companyMap.sources.facts.nobody')}</option>
            {!isKnown && <option value={responsible}>{source.owner?.name ?? t('web.data.record.gone')}</option>}
            {(members.value ?? []).map((member) => <option key={member.userId} value={member.userId}>{shortName(nameOf(member))}</option>)}
          </select>
        </Labelled>
      )}
      {!personal && isOfCowork && (
        <p className="text-label-sm text-secondary" data-audience="cowork">
          {database === null
            ? t('companyMap.sources.change.ofGone')
            : <>{t('companyMap.sources.change.ofCowork')}{' '}<ShellLink href={dataSettingsPath(slug, database)} className={LINK}>{t('companyMap.sources.change.ofCoworkGo')}</ShellLink></>}
        </p>
      )}
      {!personal && !isOfCowork && (
        <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy}>
          <legend className="pb-1 text-label-sm font-medium">{t('companyMap.sources.facts.seenBy')}</legend>
          {COMPANY_SOURCE_AUDIENCES.map((one) => (
            <label key={one} className="flex cursor-pointer items-start gap-2.5 py-1 text-label pointer-coarse:py-2.5">
              <input type="radio" name={`${id}-of`} checked={of === one} onChange={() => typed(setOf)(one)} className="mt-1 size-4 shrink-0 accent-accent-solid" data-audience-choice={one} />
              <span className="min-w-0">{t(`companyMap.sources.seenBy.${one}`)}</span>
            </label>
          ))}
          {of === 'people' && <PeopleChoice members={members} chosen={chosen} busy={busy} onChosen={typed(setChosen)} />}
        </fieldset>
      )}
      {!(wrong && Object.keys(wrong).length > 0) && <Refused error={error} describe={sourceProblem} />}
    </SettingsDialog>
  )
}
