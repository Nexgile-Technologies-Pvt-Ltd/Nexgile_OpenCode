/** Which connected area for tests is asked, and for which project. One project alone is no question. */
import { useTranslation } from 'react-i18next'
import { Choice } from './parts'
import type { PlacesToAsk } from './use-places'

export function PlaceChoices({ of: { places, place, choosePlace, projects, project, chooseProject, lacks }, name, label, disabled, className }: { of: PlacesToAsk; name: string; /** What the area does here. */ label: string; disabled: boolean; className?: string }) {
  const { t } = useTranslation()
  if (!place) return null
  return (
    <>
      <Choice
        isLong name={`${name}-place`} label={label} value={place.key} disabled={disabled} options={places!.map(({ key, name: runtime, area }) => [key, t('studio.contentRules.where.runtimeArea', { name: runtime, area })] as const)}
        onChange={choosePlace} {...(className && { className })}
      />
      {projects.length > 1 && (
        <Choice isLong name={`${name}-project`} label={t('studio.contentRules.judged.who.project')} value={project?.id ?? ''} disabled={disabled} options={projects.map(({ id, title }) => [id, title] as const)} onChange={chooseProject} {...(className && { className })} />
      )}
      {lacks === 'unit' && <p className="basis-full text-label-sm text-secondary" data-place-lacks="unit">{t('studio.contentRules.place.otherUnit')}</p>}
    </>
  )
}
