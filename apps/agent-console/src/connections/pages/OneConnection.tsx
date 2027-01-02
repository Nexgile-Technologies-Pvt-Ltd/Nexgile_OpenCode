/**
 * One connection of the area, whatever its kind: where it leads, how the Runtime signs in, its test, who has changed what and who works with it. It is a page
 * of its own, or stands beside the list. The Runtime describes the fields of each kind, so a further kind needs only words here (`../../http-services/words.ts`).
 */
import { type ReactNode, useRef } from 'react'
import { DatabaseShown } from '../../databases/pages/DatabaseShown.tsx'
import { mayConnect } from '../../http-services/address.ts'
import { ReadPage, SavedPage, type SavedPageProps, Shown } from '../../http-services/pages/SavedPage.tsx'
import { SettingsShown } from '../../http-services/pages/Settings.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { wordsOfKind } from '../../http-services/words.ts'
import { shownSystem, wordsOfDocuments } from '../document-systems.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { factsPath, indexPath } from '../../knowledge/address.ts'
import { serverPath } from '../../mcp/address.ts'
import { agentPath } from '../../other-agents/address.ts'
import { type AreaOfMe, type ConsolePageProps, isHere } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown as Asked, useAnswer, useTexts } from '../../state/console.tsx'
import type { Ready } from '../../systems/state.ts'
import { kindName } from '../kind-names.ts'
import { type Listed, systemName } from '../kinds.ts'
import { useWithChanges } from './ChangesStrip.tsx'
import { GoOn } from './GoOn.tsx'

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
const INDEX = { path: 'connections/index', load: async () => (await withLateTexts(import('../../knowledge/pages/IndexShown.tsx'), 'bases.index', 'connect', 'connect.field', 'content.kind')).IndexShown }
const GRAPH = { path: 'connections/graph', load: async () => (await withLateTexts(import('../../knowledge/pages/GraphShown.tsx'), 'bases.facts', 'bases.graph', 'bases.index', 'connect', 'connect.field', 'content.kind')).GraphShown }
const FORM = { path: 'connections/change', load: async () => (await import('./ChangeOne.tsx')).ChangeOne }
const ACCOUNT = { path: 'connections/account', load: async () => (await import('./AccountOf.tsx')).AccountOf }
const SECRET = { path: 'connections/secret', load: async () => (await import('./EventSecret.tsx')).EventSecret }
/** Tools and skills are chosen on a page of their own, so nobody changes these here. */
const HAS_WHOLE_PAGE: readonly string[] = ['a2a', 'graph', 'index', 'mcp']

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
  // it stays where it was while somebody connects an account or takes it back
  const isFirst = useRef<boolean | null>(null)
  if (listed?.ready) isFirst.current ??= needsAccount(listed.ready)
  const withAccount = (data: Held, settings: ReactNode) => {
    const ofPerson = hasAccount(data) && <OpenPage page={ACCOUNT} {...{ area, name, about, data, listed, refresh }} known={all} />
    const account = (
      <>
        {ofPerson}
        {data.eventSecret && <OpenPage page={SECRET} {...{ area, name, at, refresh }} held={{ ...data, eventSecret: data.eventSecret }} mayChange={mayConnect(area) && data.from === 'page'} />}
      </>
    )
    const goOn = <GoOn area={area.id} connection={name} waits={ofPerson !== false && listed?.ready?.way === 'area' && listed.ready.account?.state !== 'ready'} />
    return isFirst.current ? <>{goOn}{account}{settings}</> : <>{goOn}{settings}{account}</>
  }
  if (!mayConnect(area)) {
    return (
      <ReadPage {...shared} me={me}>
        {(data) => withAccount(data, <Settings area={area} name={name} data={data} now={null} />)}
      </ReadPage>
    )
  }
  return (
    <SavedPage {...shared} me={me} list={list} hasOwnTest={({ kind, from }) => kind === 'sql' && from === 'page'}>
      {(data, now) => withAccount(data, data.from === 'page' && !HAS_WHOLE_PAGE.includes(data.kind) ? <OpenPage page={FORM} {...{ data, now, listed, at, refresh }} /> : <Settings area={area} name={name} data={data} now={now} />)}
    </SavedPage>
  )
}

/** Without a field: what holds, and where somebody can change it. */
function Settings({ area, name, data, now }: { area: AreaOfMe; name: string; data: Held; now: Now | null }) {
  const { t } = useTexts()
  const { kind } = data
  const whole = wholePage(area, name, data)
  return (
    <Shown area={area} name={name} data={data} now={now} elsewhere={whole === null ? null : { to: whole, words: `connect.whole.${kind as 'mcp' | 'a2a' | 'graph' | 'index'}` }}>
      {kind === 'sql' ? <DatabaseShown held={data} /> : kind === 'index' ? <OpenPage page={INDEX} held={data} /> : kind === 'graph' ? <OpenPage page={GRAPH} held={data} /> : kind === 'document_system' ? <SettingsShown held={shownSystem(data)} words={wordsOfDocuments(String(data.settings.system))} /> : <SettingsShown held={data} words={wordsOfKind(kind)} />}
    </Shown>
  )
}

/** Where somebody sees and changes more of it than here. Null: nowhere, or not this person. */
function wholePage(area: AreaOfMe, name: string, { kind, settings }: Held): string | null {
  if (kind === 'mcp') return isHere({ feature: 'mcp' }, area) ? serverPath(area.id, name) : null
  if (kind === 'a2a') return isHere({ feature: 'a2a' }, area) ? agentPath(area.id, name) : null
  if (!isHere({ feature: 'knowledge' }, area) || !mayConnect(area)) return null
  if (kind === 'graph') return isHere({ feature: 'knowledge_facts' }, area) ? factsPath(area.id, String(settings.base), 'graph') : null
  return kind === 'index' && isHere({ feature: 'outside_index' }, area) ? indexPath(area.id, String(settings.base)) : null
}

/** Nothing works before somebody connects an account, so that stands above a long list of actions. Where each person has their own, everybody comes to this page for it. */
const needsAccount = ({ way, account }: Ready): boolean => way === 'person' || (way === 'area' && account?.state !== 'ready')

/** Of the area, or of each person. A key belongs to nobody, and stands beside the way to sign in. */
const hasAccount = ({ kind, settings: { sign_in: signIn } }: Held): boolean => kind === 'app' || (typeof signIn === 'object' && signIn !== null && 'person' in signIn)
