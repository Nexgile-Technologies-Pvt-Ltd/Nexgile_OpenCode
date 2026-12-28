/** What the agents of the area remember, the memory that changed last first. The address has the search in it. */
import { MemoryTabs } from '../../kept/pages/MemoryTabs.tsx'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { aboutText } from '../words.ts'
import { GrowthCard, MineCard } from './AroundMemory.tsx'

export function MemoryList({ area: ofPerson, me }: { area: AreaOfMe; me: { name: string } }) {
  const area = ofPerson.id
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, agent, after] = [asked.get('search')?.trim() ?? '', asked.get('agent') ?? '', asked.get('after') ?? '']
  const [name, id] = agent.split('/')
  const known = useAnswer('memory.list', { params: { area }, query: { ...(search && { search }), ...(name && id && { package: name, agent: id }), ...(after && { after }) } })
  const { data } = known
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area, 'memory') + (text && `?${text}`))
  }
  const hasMore = isHere({ feature: 'memory' }, ofPerson)
  const nothing = t(search || agent || after ? 'memory.nothing' : 'memory.empty')
  // one that has nothing any more is still what the address asks for
  const agents = [...new Set([...(data?.agents.map((one) => `${one.package}/${one.agent}`) ?? []), ...(agent ? [agent] : [])])].sort()
  return (
    <Page title={t('memory.title')}>
      <MemoryTabs area={ofPerson} shown="all" />
      <p className="mb-4 max-w-prose text-secondary">{t('memory.explained')}</p>
      <div className={hasMore ? 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]' : ''}>
        <div className="min-w-0">
          <ListForm values={{ search, agent }} from={after} found={data ? { count: data.memories.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={go} className="max-w-3xl">
            <ListField label={t('memory.search')} className="min-w-0 flex-1 basis-64">
              <input name="search" type="search" maxLength={500} className={FIELD} />
            </ListField>
            <ListField label={t('memory.agent')} className="basis-56">
              <select name="agent" className={FIELD}>
                <option value="">{t('memory.agent.all')}</option>
                {agents.map((one) => (
                  <option key={one} value={one}>
                    {one}
                  </option>
                ))}
              </select>
            </ListField>
          </ListForm>
          <KnownPart known={known}>
            {data?.memories.length === 0 && <Notice>{nothing}</Notice>}
            {data && data.memories.length > 0 && (
              <ul className="max-w-3xl divide-y divide-subtle rounded-lg border bg-paper">
                {data.memories.map((memory) => (
                  <li key={memory.id} className="px-4 py-3">
                    <Link to={areaPath(area, 'memory', memory.id)} className="font-medium break-words underline-offset-2 hover:underline">
                      <bdi>{aboutText(texts, memory.about)}</bdi>
                    </Link>
                    <p className="text-label break-words text-secondary">
                      {t('memory.of', { agent: memory.agent, package: memory.package })} · {t('memory.count', { count: memory.entries })} · {t('memory.changed', { at: momentIn(language, Date.parse(memory.changedAt), data.timeZone) })}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {data && (
              <ListPages
                label={t('memory.pages')}
                back={after ? { text: t('memory.newest'), go: () => go({ search, agent }) } : null}
                on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ search, agent, after: data.next! }) }}
              />
            )}
          </KnownPart>
        </div>
        {hasMore && (
          <div className="min-w-0 space-y-4">
            <GrowthCard area={area} agent={agent} />
            <MineCard area={ofPerson} me={me} />
          </div>
        )}
      </div>
    </Page>
  )
}
