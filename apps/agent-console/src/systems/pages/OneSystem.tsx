/** One system of the catalogue: what it can do, and its accounts, tests, uses and changes in this area. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts, type Shown } from '../../state/console.tsx'
import { Lost } from '../../state/lost.ts'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { LinkButton } from '../../ui/Link.tsx'
import { Page } from '../../ui/Page.tsx'
import { Tabs as OnePageInParts } from '../../ui/Tabs.tsx'
import { Said, useHeard } from '../../ui/Voice.tsx'
import { checkPath, systemPath, type Tab, TABS } from '../address.ts'
import { BackToSystems, StatePill, Tried, WithOthers } from '../parts.tsx'
import { type Connected, connectedIn, systemState } from '../state.ts'
import { mayTest } from '../TestConnection.tsx'
import { Accounts } from './Accounts.tsx'
import { Actions } from './Actions.tsx'
import { History } from './History.tsx'
import { NoConnection } from './NoConnection.tsx'
import { Tests } from './Tests.tsx'
import { UsedBy } from './UsedBy.tsx'

const NAMES: Record<Tab, TextKey> = { '': 'connections.tab.actions', accounts: 'connections.tab.accounts', test: 'connections.tab.test', 'used-by': 'connections.tab.uses', changes: 'connections.tab.changes' }

/** What each part of the page gets. */
export interface OfSystemProps {
  area: AreaOfMe
  app: AppDescription
  /** Those of the area that lead to this system. */
  connections: readonly Connected[]
  /** The one that is looked at, or null when there is none. */
  chosen: Connected | null
  known: Shown<unknown>
  /** Of the area: every time on the page is in it. */
  timeZone: string | undefined
  /** The area is for tests. */
  isForTests: boolean
}

export function OneSystem({ app, area, tab }: { app: AppDescription; area: AreaOfMe; tab: Tab }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  usePlace()
  const known = useAnswer('connections.list', { params: { area: area.id } })
  const connections = connectedIn(known.data?.connections ?? []).filter(({ ready }) => ready.app === app.id)
  const wanted = address.query().get('connection')
  const chosen = connections.find(({ name }) => name === wanted) ?? connections[0] ?? null
  const of = { area, app, connections, chosen, known, timeZone: known.data?.timeZone, isForTests: known.data?.isForTests ?? false }
  const isOfOne = tab === '' || tab === 'used-by' || tab === 'changes'
  return (
    <Page
      title={app.name}
      of={t('connections.title')}
      above={<BackToSystems area={area.id} />}
      known={known}
      actions={
        <div className="flex flex-wrap items-center gap-3">
          {known.data && <StatePill state={systemState(connections)} isFree={app.sign_in.none !== undefined} />}
          {chosen !== null && area.roles.includes('administrator') && <LinkButton to={checkPath(area.id, app.id, chosen.name)}>{t('connections.check')}</LinkButton>}
          {mayTest(area.roles) && <TestAll area={area.id} connections={connections} refresh={known.refresh} />}
        </div>
      }
    >
      <p className="-mt-3 mb-3 text-secondary sm:-mt-5">{app.short[language]}</p>
      <p className="mb-2 text-label text-secondary">
        <Tried app={app} />
      </p>
      <WithOthers area={area.id} app={app.id} />
      <Tabs area={area.id} app={app.id} tab={tab} connection={wanted} />
      {isOfOne && connections.length > 1 && (
        <label className="mb-4 block w-full text-label sm:w-72">
          <span className="mb-1 block text-secondary">{t('connections.choose')}</span>
          <select value={chosen!.name} onChange={(event) => address.go(systemPath(area.id, app.id, { ...inAddress(address.query()), tab, connection: event.target.value }), { replace: true })} className={FIELD}>
            {connections.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      )}
      {tab === '' ? <Actions {...of} /> : tab === 'accounts' ? <Accounts {...of} /> : tab === 'test' ? <Tests {...of} /> : chosen === null ? <NoConnection area={area.id} app={app} /> : tab === 'used-by' ? <UsedBy key={chosen.name} area={area} connection={chosen} timeZone={of.timeZone} /> : <History key={chosen.name} area={area.id} connection={chosen.name} timeZone={of.timeZone} />}
      {tab !== '' && <AreaClock timeZone={of.timeZone} />}
    </Page>
  )
}

const inAddress = (query: URLSearchParams): { action: string | null; start: string | null } => ({ action: query.get('action'), start: query.get('start') })

function Tabs({ area, app, tab, connection }: { area: string; app: string; tab: Tab; connection: string | null }) {
  const { t } = useTexts()
  // the focus stays on the link, and what it shows stands below
  useHeard(() => t('connections.part.shown', { part: t(NAMES[tab]) }), { when: tab })
  return <OnePageInParts label={t('connections.parts')} tabs={TABS.map((one) => ({ to: systemPath(area, app, { tab: one, connection }), name: t(NAMES[one]), isShown: one === tab }))} />
}

/** One after the other: the system is asked for each account, and nobody shall ask it for twenty at once. */
function TestAll({ area, connections, refresh }: { area: string; connections: readonly Connected[]; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<'idle' | 'asks' | { done: number } | Lost>('idle')
  const ofArea = connections.filter(({ ready }) => ready.way !== 'person')
  if (ofArea.length === 0) return null
  const test = async (): Promise<void> => {
    setState('asks')
    let done = 0
    let isLost = false
    for (const { name } of ofArea) {
      try {
        await client('connections.test', { params: { area, connection: name } })
        done++
      } catch {
        isLost = true
      }
    }
    await refresh()
    setState(isLost ? new Lost() : { done })
  }
  return (
    <>
      <Button look="main" disabled={state === 'asks'} onClick={() => void test()}>
        {t('connections.test.all')}
      </Button>
      <Said isResult when={state} className="text-label empty:hidden">
        {state instanceof Lost ? t('connections.test.unsure') : typeof state === 'object' ? t('connections.test.all.done', { count: state.done }) : null}
      </Said>
    </>
  )
}

