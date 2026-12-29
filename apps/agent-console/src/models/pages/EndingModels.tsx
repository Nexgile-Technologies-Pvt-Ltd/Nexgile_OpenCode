/** Above the roles: a model that they work with is switched off soon, or was. */
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { dayIn } from '../../ui/time.ts'
import { CATALOGUE, type Catalogue, endingIn, placeOf, queryOf } from '../catalogue.ts'
import { rolesText } from '../catalogue-words.ts'

const FIRST_ENDING = 3

export function EndingModels({ area, catalogue }: { area: string; catalogue: Catalogue }) {
  const texts = useTexts()
  const { t, language } = texts
  const ending = endingIn(catalogue)
  if (ending.length === 0) return null
  const more = ending.length - FIRST_ENDING
  return (
    <div className="mb-6 grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-3 xl:max-w-7xl">
      {ending.slice(0, FIRST_ENDING).map((one) => {
        const { day, state, instead } = one.ends!
        const model = visible(one.model)
        const roles = new Set(one.usedIn.map(({ role }) => role))
        // another one has to do the same work
        const asked = { tools: catalogue.agents.some((agent) => agent.tools && roles.has(agent.role)) ? 'yes' : '' }
        return (
          <Notice key={placeOf(one)} kind={state === 'over' ? 'bad' : 'info'} title={t(state === 'over' ? 'models.choose.ending.over' : 'models.choose.ending.soon', { model, day: dayIn(language, day) })}>
            <p className="wrap-anywhere">
              {t(state === 'over' ? 'models.choose.ending.what.over' : 'models.choose.ending.what', { roles: rolesText(texts, one.usedIn) })}{' '}
              {instead !== null && t('models.choose.ends.instead', { model: visible(instead) })}
            </p>
            <Link to={`${areaPath(area, 'models', CATALOGUE)}${queryOf(asked)}`} aria-label={t('models.choose.ending.go.of', { model })} className="font-medium underline underline-offset-2">
              {t('models.choose.ending.go')}
            </Link>
          </Notice>
        )
      })}
      {more > 0 && <p className="text-label">{t('models.choose.ending.more', { count: more })}</p>}
    </div>
  )
}
