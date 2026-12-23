/**
 * **What can this person see?** (SGN-7): what one person sees of the project, for its Owners and Admins, as the server works
 * it out with the rule that decides it (`specs.areas.sees`).
 */
import { useCallback, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecPersonSees, SpecsRole } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { ROLE_KEYS, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'

export const SEES_KEYS: Readonly<Record<SpecPersonSees['sees'], string>> = {
  project: 'specs.areas.sees.project',
  areas: 'specs.areas.sees.areas',
  documents: 'specs.areas.sees.documents',
  nothing: 'specs.areas.sees.nothing',
}

/** One kind of thing with its number and names; nothing for none. */
function Kind({ label, count, items, name }: { label: string; count: number; items: readonly { id: string; title: string }[]; name: string }) {
  const { t } = useTranslation()
  const id = useId()
  if (count === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1" data-sees={name} data-count={count}>
      <h3 id={id} className="text-label-sm font-medium">{label}</h3>
      <ul className="flex flex-col gap-0.5">
        {items.map(item => <li key={item.id} className="min-w-0 break-words text-label-sm" {...nameProps(item.title, 200)} />)}
      </ul>
      {count > items.length && <p className="text-label-sm text-foreground/70">{t('specs.areas.sees.more', { count: count - items.length })}</p>}
    </section>
  )
}

/** The answer, apart from the request (unit tests render it with `react-dom/server`). */
export function PersonSees({ value, name }: { value: SpecPersonSees; name: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const role = value.role && Object.hasOwn(ROLE_KEYS, value.role) ? t(ROLE_KEYS[value.role as SpecsRole]) : null
  const numbers: Array<[string, number]> = [
    ['specs.areas.sees.count.documents', value.documents],
    ['specs.areas.sees.count.workItems', value.workItems],
    ['specs.areas.sees.count.testCases', value.testCases],
  ]
  let more: ReactNode = null
  if (value.sees === 'areas' || value.sees === 'documents') {
    more = (
      <>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm text-foreground/80" data-sees-numbers="">
          {numbers.filter(([, n]) => n > 0).map(([key, n]) => <li key={key}>{t(key, { count: n, number: formatNumber(n, { locale }) })}</li>)}
        </ul>
        <Kind name="features" label={t('specs.areas.sees.features', { count: value.features.count })} count={value.features.count} items={value.features.items} />
        <Kind name="specs" label={t('specs.areas.sees.specs', { count: value.specs.count })} count={value.specs.count} items={value.specs.items} />
        <Kind name="shared" label={t('specs.areas.sees.shared', { count: value.shared.count })} count={value.shared.count} items={value.shared.items} />
        <Kind name="knowledge" label={t('specs.areas.sees.knowledge', { count: value.knowledgeFiles.count })} count={value.knowledgeFiles.count} items={value.knowledgeFiles.items} />
      </>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-person-sees={value.sees}>
      <p className="break-words text-label-sm">
        {t(value.sees === 'areas' && value.areas.length === 0 ? 'specs.areas.sees.areasGone' : SEES_KEYS[value.sees], { name })}
        {role && <> {t('specs.areas.sees.role', { role })}</>}
      </p>
      {more}
    </div>
  )
}

export function SeesDialog({ client, orgId, projectId, person, onClose }: { client: SpecsClient; orgId: string; projectId: string; person: { userId: string; name: string }; onClose(): void }) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.areas.sees', { params: { orgId, projectId, userId: person.userId } }), [client, orgId, projectId, person.userId])
  const { state, reload } = useQuietRead<SpecPersonSees>(read, orgId, projectId)
  return (
    <SettingsDialog
      name="person-sees"
      title={t('specs.areas.sees.title', { name: person.name })}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={onClose}
      actions={<PrimaryButton type="submit" autoFocus>{t('specs.areas.sees.close')}</PrimaryButton>}
    >
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.areas.sees.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && <PersonSees value={state.value} name={person.name} />}
    </SettingsDialog>
  )
}
