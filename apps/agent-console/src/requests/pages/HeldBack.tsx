/** On the page of a request that agents have to keep to: whether anything holds them back for this person, and the way to it. */
import { useAnswer, useTexts } from '../../state/console.tsx'
import { classOf } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { noMeantBy, pathToNewNo } from '../said-no.ts'
import { NoTable } from './NoList.tsx'
import { type PartProps, Step } from './RequestPage.tsx'

export function HeldBack({ area, request: { number, what, state, mayChange } }: Pick<PartProps, 'area' | 'request'>) {
  const { t } = useTexts()
  const known = useAnswer('said_no.list', { params: { area: area.id }, query: { request: number } })
  const { data } = known
  const isMeant = noMeantBy(what) !== null && state !== 'over'
  const hasSome = data !== null && data !== undefined && data.list.length > 0
  // of another kind of request only what somebody has noted for it all the same
  if (!isMeant && !hasSome) return null
  return (
    <Step id="agents" name={t('requests.agents.step')}>
      <KnownPart known={known}>
        {data && <p className="text-label" data-holds={String(data.list.length)}>{t(hasSome ? 'requests.agents.step.some' : 'requests.agents.step.none')}</p>}
        {hasSome && <NoTable area={area} list={data.list} at={known.at} refresh={known.refresh} isOfRequest />}
        {data && mayChange && state !== 'over' && <Link to={pathToNewNo(area.id, number)} className={classOf(hasSome ? 'usual' : 'main')}>{t(hasSome ? 'requests.agents.step.more' : 'requests.agents.step.add')}</Link>}
      </KnownPart>
    </Step>
  )
}
