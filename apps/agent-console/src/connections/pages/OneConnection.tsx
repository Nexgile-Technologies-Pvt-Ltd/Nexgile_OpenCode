/**
 * One connection of the area, whatever its kind: where it leads, how the Runtime signs in, its test, who has changed what and who works with it. It is a page
 * of its own, or stands beside the list. The Runtime describes the fields of each kind, so a further kind needs only words here (`../../http-services/words.ts`).
 */
import type { ReactNode } from 'react'
import { DatabaseShown } from '../../databases/pages/DatabaseShown.tsx'
import { mayConnect } from '../../http-services/address.ts'
import { ReadPage, SavedPage, type SavedPageProps, Shown } from '../../http-services/pages/SavedPage.tsx'
import { SettingsShown } from '../../http-services/pages/Settings.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { wordsOfKind } from '../../http-services/words.ts'
import { serverPath } from '../../mcp/address.ts'
import { agentPath } from '../../other-agents/address.ts'
import { type AreaOfMe, type ConsolePageProps, isHere } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown as Asked, useAnswer, useTexts } from '../../state/console.tsx'
import { kindName, type Listed, systemName } from '../kinds.ts'
import { useWithChanges } from './ChangesStrip.tsx'

interface OneConnectionProps extends Pick<ConsolePageProps, 'area' | 'me'> {
  name: string
  /** What the list says of it. */
  all: Asked<{ connections: Listed[] }>
  above: ReactNode
  /** The address of the list, for whoever has removed it. */
  list: string
}
type Now = Parameters<SavedPageProps['children']>[1]
/** Whoever only reads needs no form, and most connections have no account of a person. */
const FORM = { path: 'connections/change', load: async () => (await import('./ChangeOne.tsx')).ChangeOne }
const ACCOUNT = { path: 'connections/account', load: async () => (await import('./AccountOf.tsx')).AccountOf }
/** Tools and skills are chosen on a page of their own, so nobody changes these here. */
const HAS_WHOLE_PAGE: readonly string[] = ['a2a', 'index', 'mcp']

export function OneConnection({ area, me, name, all, above, list }: OneConnectionProps) {
  const { t } = useTexts()
  const known = useWithChanges(area.id, name, useAnswer('connections.get', { params: { area: area.id, connection: name } }))
  const listed = all.data?.connections.find((one) => one.name === name)
  const about = listed ? systemName(t, listed) : known.data ? kindName(t, known.data.kind) : ''
  const refresh = async (): Promise<void> => void (await Promise.all([known.refresh(), all.refresh()]))
  /** When the page heard last both of the connection and of the list. */
  const at = known.at === null || all.at === null ? null : Math.min(known.at, all.at)
  // the list says what became of it, too
  const both = { ...known, refresh }
  const shared = { area, name, above, about, known: both }
  if (!mayConnect(area)) {
    return (
      <ReadPage {...shared}>
        {(data) => (
          <>
            <Settings area={area} name={name} data={data} now={null} />
            {hasAccount(data) && <OpenPage page={ACCOUNT} {...{ area, name, about, data, listed, at, refresh }} known={all} />}
          </>
        )}
      </ReadPage>
    )
  }
  return (
    <SavedPage {...shared} me={me} list={list} hasOwnTest={({ kind, from }) => kind === 'sql' && from === 'page'}>
      {(data, now) => (
        <>
          {data.from === 'page' && !HAS_WHOLE_PAGE.includes(data.kind) ? <OpenPage page={FORM} {...{ data, now, listed, at, refresh }} /> : <Settings area={area} name={name} data={data} now={now} />}
          {hasAccount(data) && <OpenPage page={ACCOUNT} {...{ area, name, about, data, listed, at, refresh }} known={all} />}
        </>
      )}
    </SavedPage>
  )
}

/** Without a field: what holds, and where somebody can change it. */
function Settings({ area, name, data, now }: { area: AreaOfMe; name: string; data: Held; now: Now | null }) {
  const { t } = useTexts()
  const { kind } = data
  const whole = kind === 'mcp' && isHere({ feature: 'mcp' }, area) ? serverPath(area.id, name) : kind === 'a2a' && isHere({ feature: 'a2a' }, area) ? agentPath(area.id, name) : null
  return (
    <Shown area={area} name={name} data={data} now={now} elsewhere={whole === null ? null : { to: whole, words: kind === 'mcp' ? 'connect.whole.mcp' : 'connect.whole.a2a' }}>
      {kind === 'sql' ? <DatabaseShown held={data} /> : <SettingsShown held={data} words={wordsOfKind(kind)} />}
    </Shown>
  )
}

/** Of the area, or of each person. A key belongs to nobody, and stands beside the way to sign in. */
const hasAccount = ({ kind, eventSecret, settings: { sign_in: signIn } }: Held): boolean => kind === 'app' || eventSecret !== null || (typeof signIn === 'object' && signIn !== null && 'person' in signIn)
