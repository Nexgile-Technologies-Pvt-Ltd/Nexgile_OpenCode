/** Everything that was found worth keeping in cases and waits for a yes, the newest first. The address has the agent in it. */
import { MemoryTabs } from '../../kept/pages/MemoryTabs.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { asOf, ProposalList } from './Proposals.tsx'

export function WaitingPage({ area: ofPerson }: { area: AreaOfMe }) {
  const area = ofPerson.id
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [agent, after] = [asked.get('agent') ?? '', asked.get('after') ?? '']
  const [name, id] = agent.split('/')
  const query = { ...(name && id ? { package: name, agent: id } : {}), ...(after && { after }) }
  // without a question it is the answer from which the parts above have their number
  const all = useAnswer('memory.proposals', { params: { area } })
  const known = useAnswer('memory.proposals', { params: { area }, ...(Object.keys(query).length > 0 && { query }) })
  const { data } = known
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area, 'memory', 'waiting') + (text && `?${text}`))
  }
  const nothing = t(after ? 'memories.waits.noMore' : agent ? 'memories.waits.noneHere' : 'memories.waits.none')
  // one of which nothing waits any more is still what the address asks for
  const agents = [...new Set([...(data?.agents.map((one) => `${one.package}/${one.agent}`) ?? []), ...(agent ? [agent] : [])])].sort()
  return (
    <Page title={t('memory.title')} open={t('memories.waits.title')}>
      <MemoryTabs area={ofPerson} shown="waiting" />
      <div className="max-w-3xl">
        <p className="mb-4 max-w-prose text-secondary">{t('memories.waits.explained')}</p>
        {agents.length > 0 && (
          <ListForm values={{ agent }} from={after} found={data ? { count: data.proposals.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={go}>
            <ListField label={t('memory.agent')} className="min-w-0 flex-1 basis-56">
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
        )}
        <KnownPart known={known}>
          {data && (
            <>
              {data.count === 0 || data.proposals.length === 0 ? <Notice>{nothing}</Notice> : <p className="mb-2 text-label font-medium">{t('memories.waits.count', { count: data.count })}</p>}
              <ProposalList area={area} timeZone={data.timeZone} proposals={data.proposals} as={asOf(ofPerson)} at={known.at} refresh={() => Promise.all([known.refresh(), ...(Object.keys(query).length > 0 ? [all.refresh()] : [])])} />
              {data.proposals.length > 0 && <AreaClock timeZone={data.timeZone} />}
              <ListPages
                label={t('memories.waits.pages')}
                back={after ? { text: t('memory.newest'), go: () => go({ agent }) } : null}
                on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ agent, after: data.next! }) }}
              />
            </>
          )}
        </KnownPart>
      </div>
    </Page>
  )
}
