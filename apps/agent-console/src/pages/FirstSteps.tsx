/** On the overview of an area in which no release is active yet: what an agent needs before it can work here, what of it is there, and who does the rest. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { Dot } from '../runs/pages/StateMark.tsx'
import { areaPath } from '../state/address.ts'
import { useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { type AreaOfMe, isHere, maySee } from './index.ts'

type Steps = NonNullable<Answer<'area.get'>['firstSteps']>

interface Step {
  id: 'operator' | 'model' | 'release'
  isThere: boolean
  says: string
  /** Who does it, for whoever may not. Left out where the sentence says it, or where nothing is left to do. */
  who?: string
  /** Where the reader does it, or looks at it. */
  leads?: { to: string; name: string }
}

export function FirstSteps({ area, steps: { hasOperator, hasModel, installed, hasStudio } }: { area: AreaOfMe; steps: Steps }) {
  const { t } = useTexts()
  const at = (...path: string[]): string => areaPath(area.id, ...path)
  const mayGive = maySee({ needs: 'people.give_role' }, area.roles)
  const mayInstall = maySee({ needs: 'releases.install' }, area.roles)
  /** Where the settings file alone says the models, nobody adds one on a page. */
  const isOnPage = isHere({ feature: 'models' }, area) && isHere({ feature: 'settings' }, area)
  const mayAdd = isOnPage && maySee({ needs: 'models.save_connection' }, area.roles)
  const seesReleases = maySee({ needs: 'releases.changes' }, area.roles)

  const all: Step[] = [
    {
      id: 'operator',
      isThere: hasOperator,
      says: t(hasOperator ? 'firstSteps.operator.there' : 'firstSteps.operator.missing'),
      ...(!hasOperator && (mayGive ? { leads: { to: at('access'), name: t('firstSteps.operator.give') } } : { who: t('firstSteps.operator.who') })),
    },
    {
      id: 'model',
      isThere: hasModel,
      says: t(hasModel ? 'firstSteps.model.there' : 'firstSteps.model.missing'),
      ...(!hasModel && (mayAdd ? { leads: { to: at('models', 'add'), name: t('firstSteps.model.add') } } : { who: t(isOnPage ? 'firstSteps.model.who' : 'firstSteps.model.inFile') })),
    },
    {
      id: 'release',
      isThere: false,
      says: installed > 0 ? t('firstSteps.release.installed', { count: installed }) : t(hasStudio ? 'firstSteps.release.missing.studio' : 'firstSteps.release.missing'),
      ...(!mayInstall && { who: t(installed > 0 ? 'firstSteps.release.who.activate' : 'firstSteps.release.who') }),
      ...(seesReleases && (mayInstall || installed > 0) && { leads: { to: at('releases'), name: t(mayInstall ? (installed > 0 ? 'firstSteps.release.activate' : 'firstSteps.release.install') : 'firstSteps.release.look') } }),
    },
  ]
  return (
    <section aria-labelledby="first-steps" className="mb-6 max-w-prose">
      <h2 id="first-steps" className="mb-2 text-label-lg font-semibold">
        {t('firstSteps.title')}
      </h2>
      <p className="mb-2 text-secondary">{t('firstSteps.more')}</p>
      <ol className="divide-y divide-subtle rounded-lg border bg-paper">
        {all.map(({ id, isThere, says, who, leads }) => (
          <li key={id} data-first-step={id} className="px-4 py-3">
            <h3 className="flex flex-wrap items-center justify-between gap-x-4 font-medium">
              {t(`firstSteps.${id}` as TextKey)}
              <span className="inline-flex items-center gap-2 text-label font-medium whitespace-nowrap text-secondary">
                <Dot tone={isThere ? 'good' : 'waiting'} />
                {t(isThere ? 'firstSteps.isThere' : 'firstSteps.isMissing')}
              </span>
            </h3>
            <p className="text-secondary">
              {says} {who}
            </p>
            {leads && (
              <Link to={leads.to} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
                {leads.name}
              </Link>
            )}
          </li>
        ))}
      </ol>
      <p className="mt-2 text-label text-secondary">{t('firstSteps.then')}</p>
    </section>
  )
}
