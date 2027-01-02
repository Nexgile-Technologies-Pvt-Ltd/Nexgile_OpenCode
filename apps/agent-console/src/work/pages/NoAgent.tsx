/** Nobody to talk with in this area: whom to ask for one, and where else this person has an agent. The pages begin with the first area of a person, and that can be the wrong one. */
import { type AreaOfMe, hasWork } from '../../pages/index.ts'
import { byName, MANY_AREAS } from '../../shell/areas.ts'
import { workPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { nameInList } from '../../ui/ForTests.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Look } from '../work-pages.ts'

export function NoAgent({ area, look }: { area: AreaOfMe; look: Look }) {
  const { t, language } = useTexts()
  const { data: me } = useAnswer('me.get')
  // where everybody has a role in each department, these can be hundreds: some of them are asked, and the others stand in the choice at the top
  const others = byName(me?.areas.filter((one) => one.id !== area.id && hasWork(one)) ?? [], language)
  return (
    <>
      <Notice data-tour-at="no-agents">{look?.contact ? t('work.none.ask', { contact: visible(look.contact) }) : t('work.none.askSomebody', { area: visible(area.name) })}</Notice>
      <ul aria-label={t('work.none.elsewhere')} className="mt-4 space-y-2 empty:hidden">
        {others.slice(0, MANY_AREAS).map((one) => <Elsewhere key={one.id} area={one} />)}
      </ul>
      {others.length > MANY_AREAS && <p className="mt-4">{t('work.none.others', { count: others.length - MANY_AREAS })}</p>}
    </>
  )
}

function Elsewhere({ area }: { area: Pick<AreaOfMe, 'id' | 'name'> }) {
  const { t, language } = useTexts()
  const { data } = useAnswer('conversations.agents', { params: { area: area.id } })
  if (!data || data.agents.length === 0) return null
  const agents = new Intl.ListFormat(language).format(data.agents.slice(0, 3).map(({ title }) => visible(title)))
  return (
    <li className="break-words">
      {t(data.agents.length > 3 ? 'work.none.there.more' : 'work.none.there', { agents })}{' '}
      <Link to={workPath(area.id, 'chat')} className="font-medium underline underline-offset-2">
        {t('work.none.go', { area: visible(nameInList(t, area)) })}
      </Link>
    </li>
  )
}
