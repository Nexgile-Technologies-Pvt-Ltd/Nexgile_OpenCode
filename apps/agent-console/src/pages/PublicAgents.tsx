/** `areas/<area>/public-agents`: the agents with which people without an account talk. `public-agents/<id>`: one of them (docs/agents/public-agents.md). */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useRef } from 'react'
import { flushSync } from 'react-dom'
import { useLinesShown } from '@nexgile/ui/page-search'
import { AgentCard } from '../public-agents/pages/AgentCard.tsx'
import { OpenAgent } from '../public-agents/pages/Dialogs.tsx'
import { OneAgent } from '../public-agents/pages/OneAgent.tsx'
import { nameOf, type OfAgents, type OpenedAgent } from '../public-agents/words.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { useOpened } from '../state/use-opened.ts'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { GuideLink } from '../ui/GuideLink.tsx'
import { ListField, ListForm, useIsLong } from '../ui/ListForm.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Page } from '../ui/Page.tsx'
import { type AreaOfMe, type ConsolePageProps, maySee } from './index.ts'

/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 6
/** So many cards come at once. */
const AT_ONCE = 20

export function PublicAgents({ area, rest: [id] }: ConsolePageProps) {
  usePlace()
  return id === undefined ? <All key={area.id} area={area} /> : <OneAgent key={`${area.id}/${id}`} area={area} id={id} />
}

function All({ area: { id: area, roles } }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const known = useAnswer('public_agents.list', { params: { area } })
  const { data } = known
  const mayChange = maySee({ needs: 'public_agents.open' }, roles)
  const search = address.query().get('search')?.trim() ?? ''
  const all = (data?.agents ?? []).toSorted((one, other) => Number(one.state === 'closed') - Number(other.state === 'closed'))
  const isLong = useIsLong(search !== '' || all.length > FEW)
  const found = all.filter((one) => [nameOf(one), one.name, ...one.sites].some((text) => lookedFor(text).includes(lookedFor(search))))
  return (
    <Page
      title={t('public.title')}
      known={known}
      actions={data && mayChange && data.choices.length > 0 && <OpenAgent area={area} known={known} onOpened={(id) => address.go(areaPath(area, 'public-agents', id))} />}
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('public.what')}</p>
      {data && (
        <>
          {isLong && (
            <ListForm
              values={{ search }}
              from=""
              found={{ count: found.length, hasMore: false, nothing: t('public.nothing') }}
              send={t('runs.list.find')}
              onSend={({ search: words = '' }) => address.go(areaPath(area, 'public-agents') + (words && `?${new URLSearchParams({ search: words })}`))}
            >
              <ListField label={t('public.search')} className="min-w-0 flex-1 basis-48">
                <input name="search" type="search" maxLength={200} className={FIELD} />
              </ListField>
            </ListForm>
          )}
          {all.length === 0 && (
            <Notice>
              <p>{t('public.none')}</p>
              <p>
                {data.choices.length > 0 ? t(mayChange ? 'public.none.open' : 'public.none.ask', { count: data.choices.length }) : t('public.none.made')}{' '}
                <GuideLink guide="public-agents">{t('public.guide')}</GuideLink>
              </p>
            </Notice>
          )}
          {all.length > 0 && found.length === 0 && <p className="text-label">{t('public.nothing')}</p>}
          <Cards key={search} area={area} known={known} agents={found} mayChange={mayChange} />
        </>
      )}
    </Page>
  )
}

function Cards({ area, known, agents, mayChange }: OfAgents & { agents: OpenedAgent[]; mayChange: boolean }) {
  const { t } = useTexts()
  const [asked, setShown] = useOpened('agents', AT_ONCE)
  const shown = useLinesShown(asked)
  const list = useRef<HTMLDivElement>(null)
  const more = agents.length - shown
  return (
    <>
      <div ref={list} className="grid max-w-7xl items-start gap-6 xl:grid-cols-2">
        {agents.slice(0, shown).map((one) => (
          <AgentCard key={one.id} area={area} known={known} agent={one} mayChange={mayChange} />
        ))}
      </div>
      {more > 0 && (
        <p className="mt-6">
          <Button
            onClick={() => {
              flushSync(() => setShown(shown + AT_ONCE))
              // the button goes away with the last of them, and whoever listens goes on with the first new one
              list.current?.children[shown]?.querySelector<HTMLElement>('h2')?.focus()
            }}
          >
            {t('public.more', { count: more })}
          </Button>
        </p>
      )}
    </>
  )
}
