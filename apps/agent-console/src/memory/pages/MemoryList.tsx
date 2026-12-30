/** What the agents of the area remember, the memory that changed last first, or the entries that say what somebody asks. The address has the search in it. */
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
import { GrowthCard, MineCard } from './AroundMemory.tsx'
import { FoundEntries } from './FoundEntries.tsx'
import { MemoryLines } from './MemoryLines.tsx'
import { WaitingCard } from './WaitingPage.tsx'
import { WhereKept } from './WhereKept.tsx'

export function MemoryList({ area: ofPerson, me }: { area: AreaOfMe; me: { name: string } }) {
  const area = ofPerson.id
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, agent, after] = [asked.get('search')?.trim() ?? '', asked.get('agent') ?? '', asked.get('after') ?? '']
  const [name, id] = agent.split('/')
  const hasMore = isHere({ feature: 'memory' }, ofPerson)
  const of = name && id ? { package: name, agent: id } : {}
  const isFinding = hasMore && search !== ''
  const known = useAnswer<'memory.list' | 'memory.find'>(isFinding ? 'memory.find' : 'memory.list', { params: { area }, query: { ...(search && { search }), ...of, ...(after && !isFinding && { after }) } })
  const { data } = known
  const found = data && 'without' in data ? data : null
  const listed = data && 'memories' in data ? data : null
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area, 'memory') + (text && `?${text}`))
  }
  const nothing = nothingOn(t, after, t(search || agent ? 'memory.nothing' : 'memory.empty'))
  const shown = found ? { count: found.entries.length + found.about.length, hasMore: found.more, nothing } : listed && { count: listed.memories.length, hasMore: listed.next !== null, nothing }
  // one that has nothing any more is still what the address asks for
  const agents = [...new Set([...(data?.agents.map((one) => `${one.package}/${one.agent}`) ?? []), ...(agent ? [agent] : [])])].sort()
  return (
    <Page title={t('memory.title')}>
      <MemoryTabs area={ofPerson} shown="all" />
      <p className="mb-4 max-w-prose text-secondary">{t('memory.explained')}</p>
      <div className={hasMore ? 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]' : ''}>
        <div className="min-w-0">
          <ListForm values={{ search, agent }} from={after} found={shown} send={t('runs.list.find')} onSend={go} className="max-w-3xl">
            <ListField label={t(hasMore ? 'memories.found.label' : 'memory.search')} className="min-w-0 flex-1 basis-64">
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
            {shown?.count === 0 && <Notice>{nothing}</Notice>}
            {found && <FoundEntries area={area} search={search} found={found} />}
            {listed && listed.memories.length > 0 && (
              <div className="max-w-3xl">
                <MemoryLines area={area} memories={listed.memories} timeZone={listed.timeZone} />
                <AreaClock timeZone={listed.timeZone} />
              </div>
            )}
            {listed && (
              <ListPages
                label={t('memory.pages')}
                back={after ? { text: t('memory.newest'), go: () => go({ search, agent }) } : null}
                on={listed.next === null ? null : { text: t('agents.list.more'), go: () => go({ search, agent, after: listed.next! }) }}
              />
            )}
          </KnownPart>
          {hasMore && <WaitingCard area={ofPerson} />}
        </div>
        {hasMore && (
          <div className="min-w-0 space-y-4">
            <GrowthCard area={area} agent={agent} />
            <MineCard area={ofPerson} me={me} />
            <WhereKept area={ofPerson} />
          </div>
        )}
      </div>
    </Page>
  )
}
