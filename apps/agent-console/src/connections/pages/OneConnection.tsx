/**
 * One connection of the area, whatever its kind: where it leads, how the Runtime signs in, its test, who has changed what and who works with it. It is a page
 * of its own, or stands beside the list. The Runtime describes the fields of each kind, so a further kind needs only words here (`../../http-services/words.ts`).
 */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { type ReactNode, useId, useMemo } from 'react'
import { DatabaseForm } from '../../databases/pages/DatabaseForm.tsx'
import { DatabaseShown } from '../../databases/pages/DatabaseShown.tsx'
import { mayConnect } from '../../http-services/address.ts'
import { formOf, type Kind } from '../../http-services/form.ts'
import { ConnectionForm } from '../../http-services/pages/ConnectionForm.tsx'
import { ReadPage, SavedPage, type SavedPageProps, Shown } from '../../http-services/pages/SavedPage.tsx'
import { CertificateLine } from '../../http-services/pages/Secret.tsx'
import { SettingsShown } from '../../http-services/pages/Settings.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { serverPath } from '../../mcp/address.ts'
import { agentPath } from '../../other-agents/address.ts'
import { type AreaOfMe, type ConsolePageProps, isHere } from '../../pages/index.ts'
import { type Shown as Asked, useAnswer, useTexts } from '../../state/console.tsx'
import { systemPath } from '../../systems/address.ts'
import { AccountState, Own } from '../../systems/pages/Accounts.tsx'
import type { Connected } from '../../systems/state.ts'
import { Link } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { kindName, type Listed, systemName } from '../kinds.ts'
import { AppForm } from './AppForm.tsx'
import { EventSecret } from './EventSecret.tsx'
import { SecretTimes } from './SecretTimes.tsx'

interface OneConnectionProps extends Pick<ConsolePageProps, 'area' | 'me'> {
  name: string
  /** What the list says of it. */
  all: Asked<{ connections: Listed[] }>
  above: ReactNode
  /** The address of the list, for whoever has removed it. */
  list: string
}
type Now = Parameters<SavedPageProps['children']>[1]
/** Tools and skills are chosen on a page of their own, so nobody changes these here. */
const HAS_WHOLE_PAGE: readonly string[] = ['a2a', 'mcp']

export function OneConnection({ area, me, name, all, above, list }: OneConnectionProps) {
  const { t } = useTexts()
  const known = useAnswer('connections.get', { params: { area: area.id, connection: name } })
  const listed = all.data?.connections.find((one) => one.name === name)
  const about = listed ? systemName(t, listed) : known.data ? kindName(t, known.data.kind) : ''
  const refresh = async (): Promise<void> => void (await Promise.all([known.refresh(), all.refresh()]))
  // the list says what became of it, too
  const both = { ...known, refresh }
  const shared = { area, name, above, about, known: both }
  if (!mayConnect(area)) {
    return (
      <ReadPage {...shared}>
        {(data) => (
          <>
            <Settings area={area} name={name} data={data} now={null} />
            <Accounts {...{ area, name, about, data, listed, refresh }} known={all} />
          </>
        )}
      </ReadPage>
    )
  }
  return (
    <SavedPage {...shared} me={me} list={list} hasOwnTest={({ kind, from }) => kind === 'sql' && from === 'page'}>
      {(data, now) => (
        <>
          {data.from === 'page' && !HAS_WHOLE_PAGE.includes(data.kind) ? <Form {...{ data, now, about, listed, refresh }} /> : <Settings area={area} name={name} data={data} now={now} />}
          <Accounts {...{ area, name, about, data, listed, refresh }} known={all} />
        </>
      )}
    </SavedPage>
  )
}

/** With fields. The kind and the system say which form it is. */
function Form({ data, now, listed, refresh }: { data: Held; now: Now; listed: Listed | undefined; refresh(): Promise<void> }) {
  const forms = useAnswer('connections.forms', { params: { area: now.area.id } })
  const { kind, settings } = data
  const system = kind === 'sql' ? String(settings.system) : null
  const form = useMemo(() => forms.data && formOf(forms.data, kind as Kind, system), [forms.data, kind, system])
  const times = data.certificate === null && data.secret === 'kept' && kind !== 'worker' && (
    <SecretTimes area={now.area} name={now.name!} times={data} part={null} timeZone={data.timeZone} mayChange refresh={refresh} />
  )
  const secret = (
    <>
      <CertificateLine {...data} />
      {times}
      {kind === 'worker' && listed && <OfFunctions area={now.area} name={now.name!} listed={listed} timeZone={data.timeZone} refresh={refresh} />}
    </>
  )
  return (
    <KnownPart known={forms} isSecond>
      {form &&
        (form.system ? (
          // another system is another database: the form and what somebody typed into it begin anew
          <DatabaseForm key={system} {...now} form={{ ...form, system: form.system }} held={data} heard={refresh}>
            {secret}
          </DatabaseForm>
        ) : kind === 'app' ? (
          <AppForm {...now} app={String(settings.app)} form={form} held={data}>
            {secret}
          </AppForm>
        ) : (
          <ConnectionForm {...now} kind={form.kind} form={form} held={data}>
            {secret}
          </ConnectionForm>
        ))}
    </KnownPart>
  )
}

/** Each function of a program has secrets of its own, and each of them ends by itself. */
function OfFunctions({ area, name, listed: { functionSecrets }, timeZone, refresh }: { area: AreaOfMe; name: string; listed: Listed; timeZone: string; refresh(): Promise<void> }) {
  const kept = functionSecrets.filter((one) => one.source === 'stored' && one.kept !== null)
  return (
    <ul className="space-y-2">
      {kept.map((one) => (
        <li key={one.name}>
          <p className="text-label font-medium wrap-anywhere">{one.name}</p>
          <SecretTimes area={area} name={name} times={one.kept!} part={one.name} timeZone={timeZone} mayChange refresh={refresh} />
        </li>
      ))}
    </ul>
  )
}

/** Without a field: what holds, and where somebody can change it. */
function Settings({ area, name, data, now }: { area: AreaOfMe; name: string; data: Held; now: Now | null }) {
  const { t } = useTexts()
  const { kind } = data
  const whole = kind === 'mcp' && isHere({ feature: 'mcp' }, area) ? serverPath(area.id, name) : kind === 'a2a' && isHere({ feature: 'a2a' }, area) ? agentPath(area.id, name) : null
  return (
    <Shown area={area} name={name} data={data} now={now} elsewhere={whole === null ? null : { to: whole, words: kind === 'mcp' ? 'connect.whole.mcp' : 'connect.whole.a2a' }}>
      {kind === 'sql' ? <DatabaseShown held={data} /> : <SettingsShown held={data} />}
    </Shown>
  )
}

/** Whose account it is. Where each person uses their own, everybody connects theirs here. */
function Accounts({ area, name, about, data, listed, refresh, known }: { area: AreaOfMe; name: string; about: string; data: Held; listed: Listed | undefined; refresh(): Promise<void>; known: Asked<unknown> }) {
  const { t } = useTexts()
  const id = useId()
  const { ready } = listed ?? {}
  const app = ready && SUMMARIES.find((one) => one.id === ready.app)
  const isOfPeople = typeof data.settings.sign_in === 'object' && data.settings.sign_in !== null && 'person' in data.settings.sign_in
  // whose key it is stands beside the key
  const hasAccount = ready !== undefined && (ready.way === 'area' || ready.way === 'person' || ready.look?.account != null || ready.lacks !== null)
  if (!hasAccount && !isOfPeople && data.eventSecret === null) return null
  const mayChange = mayConnect(area) && data.from === 'page'
  return (
    <div className="max-w-4xl space-y-4">
      {(hasAccount || isOfPeople) && (
        <section aria-labelledby={id} className="space-y-2 rounded-lg border bg-paper p-4">
          <h2 id={id} className="text-title">
            {t('connect.own.account')}
          </h2>
          {hasAccount && app ? (
            <>
              <AccountState area={area.id} app={app as Pick<AppDescription, 'name'>} connection={listed as Connected} isAdministrator={area.roles.includes('administrator')} known={{ ...known, refresh }} />
              <p className="text-label">
                <Link to={systemPath(area.id, app.id, { connection: name })} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
                  {t('connect.app.page')}
                </Link>
              </p>
            </>
          ) : (
            <Own area={area.id} system={about} connection={name} refreshList={refresh} />
          )}
        </section>
      )}
      {data.eventSecret && <EventSecret area={area} name={name} held={{ timeZone: data.timeZone, eventSecret: data.eventSecret }} mayChange={mayChange} refresh={refresh} />}
    </div>
  )
}
