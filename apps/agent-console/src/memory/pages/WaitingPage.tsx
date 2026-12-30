/** Everything that was found worth keeping in cases and waits for a yes, the newest first. The address has the agent in it. */
import { useId, useRef } from 'react'
import { MemoryTabs } from '../../kept/pages/MemoryTabs.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { ProposalList } from './Proposals.tsx'

const asOf = ({ roles }: AreaOfMe): 'answers' | 'reads' => (maySee({ needs: 'memory.answer_proposal' }, roles) ? 'answers' : 'reads')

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
    <Page title={t('memory.title')}>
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

/** So many of them stand on the page of what agents remember. */
const NEWEST = 3

/** Below what agents remember: the newest ones that wait. Without one there is no card. */
export function WaitingCard({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('memory.proposals', { params: { area: area.id } })
  const { data } = known
  const hadSome = useRef(false)
  if (data && data.count > 0) hadSome.current = true
  // after the last answer the card stays, so the keyboard does not lose its place
  if (!data || (data.count === 0 && !hadSome.current)) return null
  return (
    <section aria-labelledby={id} className="mt-6 max-w-3xl rounded-lg border bg-paper px-4 py-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('memories.waits.card')}
        </h2>
        {data.count > 0 && <Pill tone="info">{t('memories.waits.some', { count: data.count })}</Pill>}
      </div>
      {data.count === 0 && <p className="text-label text-secondary">{t('memories.waits.done.unknown')}</p>}
      <ProposalList area={area.id} timeZone={data.timeZone} proposals={data.proposals.slice(0, NEWEST)} as={asOf(area)} isShort at={known.at} refresh={known.refresh} />
      {data.count > NEWEST && (
        <div className="mt-3">
          <LinkButton to={areaPath(area.id, 'memory', 'waiting')}>{t('memories.waits.all', { count: data.count })}</LinkButton>
        </div>
      )}
    </section>
  )
}
