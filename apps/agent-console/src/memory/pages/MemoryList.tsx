/** What the agents of the area remember, the memory that changed last first. The address has the search in it. */
import { MemoryTabs } from '../../kept/pages/MemoryTabs.tsx'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { EntryList } from './EntryList.tsx'
import { MemoryLines } from './MemoryLines.tsx'

export interface MemoryListProps {
  area: AreaOfMe
  me: { name: string }
}
export function MemoryList({ area, me }: MemoryListProps) {
  const { t } = useTexts()
  const hasMore = isHere({ feature: 'memory' }, area)
  return (
    <Page title={t('memory.title')}>
      <MemoryTabs area={area} shown="all" />
      <p className="mb-4 max-w-prose text-secondary">{t(hasMore ? 'memories.explained' : 'memory.explained')}</p>
      {hasMore ? <EntryList area={area} me={me} /> : <Memories area={area.id} />}
    </Page>
  )
}

/** Where the area has nothing but what its agents write by themselves. */
function Memories({ area }: { area: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, agent, after] = [asked.get('search')?.trim() ?? '', asked.get('agent') ?? '', asked.get('after') ?? '']
  const [name, id] = agent.split('/')
  const of = name && id ? { package: name, agent: id } : {}
  const known = useAnswer('memory.list', { params: { area }, query: { ...(search && { search }), ...of, ...(after && { after }) } })
  const { data } = known
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area, 'memory') + (text && `?${text}`))
  }
  const nothing = nothingOn(t, after, t(search || agent ? 'memory.nothing' : 'memory.empty'))
  // one that has nothing any more is still what the address asks for
  const agents = [...new Set([...(data?.agents.map((one) => `${one.package}/${one.agent}`) ?? []), ...(agent ? [agent] : [])])].sort()
  return (
    <>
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
          <div className="max-w-3xl">
            <MemoryLines area={area} memories={data.memories} timeZone={data.timeZone} />
            <AreaClock timeZone={data.timeZone} />
          </div>
        )}
        {data && (
          <ListPages
            label={t('memory.pages')}
            back={after ? { text: t('memory.newest'), go: () => go({ search, agent }) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ search, agent, after: data.next! }) }}
          />
        )}
      </KnownPart>
    </>
  )
}
