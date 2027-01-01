/** Whose account a connection has. Where each person uses their own, everybody connects theirs here. And the secret with which a ready system signs what it tells the Runtime. */
import { useId } from 'react'
import { mayConnect } from '../../http-services/address.ts'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useTexts } from '../../state/console.tsx'
import { checkPath, systemPath } from '../../systems/address.ts'
import { Checked } from '../../systems/parts.tsx'
import { AccountState, Own } from '../../systems/pages/AccountState.tsx'
import type { Connected } from '../../systems/state.ts'
import { Link } from '../../ui/Link.tsx'
import type { Listed } from '../kinds.ts'
import { EventSecret } from './EventSecret.tsx'

export interface AccountOfProps {
  area: AreaOfMe
  name: string
  /** What people call the system. */
  about: string
  data: Held
  /** What the list says of it. */
  listed: Listed | undefined
  /** When the page heard last what holds. */
  at: number | null
  refresh(): Promise<void>
  known: Shown<unknown>
}

export function AccountOf({ area, name, about, data, listed, at, refresh, known }: AccountOfProps) {
  const { t } = useTexts()
  const id = useId()
  const { ready } = listed ?? {}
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
          {hasAccount ? (
            <>
              <AccountState area={area.id} app={{ name: ready.system }} connection={listed as Connected} isAdministrator={area.roles.includes('administrator')} known={{ ...known, refresh }} timeZone={data.timeZone} />
              <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label">
                <Link to={systemPath(area.id, ready.app, { connection: name })} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
                  {t('connect.app.page')}
                </Link>
                {area.roles.includes('administrator') && (
                  <Link to={checkPath(area.id, ready.app, name)} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
                    {t('connections.check')}
                  </Link>
                )}
                <Checked at={listed?.checkedAt} timeZone={data.timeZone} isFree={ready.way === 'none'} />
              </p>
            </>
          ) : (
            <Own area={area.id} system={about} connection={name} refreshList={refresh} timeZone={data.timeZone} />
          )}
        </section>
      )}
      {data.eventSecret && <EventSecret area={area} name={name} held={{ ...data, eventSecret: data.eventSecret }} mayChange={mayChange} at={at} refresh={refresh} />}
    </div>
  )
}
