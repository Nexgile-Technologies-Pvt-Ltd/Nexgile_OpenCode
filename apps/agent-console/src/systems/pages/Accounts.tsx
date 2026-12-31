/** Whose account each connection has, with the ways to connect it, to connect it again and to take it back. And how somebody sets up another connection. */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { StatePill } from '../parts.tsx'
import { stateOf } from '../state.ts'
import { type AccountProps, AccountState } from './AccountState.tsx'
import { SetUp } from './SetUp.tsx'
import type { OfSystemProps } from './SystemPage.tsx'

export function Accounts({ area, app, connections, known, timeZone }: OfSystemProps) {
  const { t } = useTexts()
  const isAdministrator = area.roles.includes('administrator')
  return (
    <div className="max-w-3xl space-y-6">
      {connections.length === 0 ? (
        <Notice>{t('connections.none', { system: app.name })}</Notice>
      ) : (
        <>
          <ul className="space-y-3">
            {connections.map((one) => (
              <li key={one.name}>
                <Account area={area.id} app={app} connection={one} isAdministrator={isAdministrator} known={known} timeZone={timeZone} />
              </li>
            ))}
          </ul>
          <p className="text-label text-secondary">{t('connections.account.several')}</p>
        </>
      )}
      <SetUp area={area} app={app} taken={connections.map(({ name }) => name)} />
    </div>
  )
}

function Account(props: AccountProps) {
  const { language } = useTexts()
  const { app, connection: { name, ready: { fields } } } = props
  const settings = Object.entries(fields)
  return (
    <section aria-labelledby={`account-${name}`} className="space-y-2 rounded-lg border bg-paper px-4 py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={`account-${name}`} tabIndex={-1} className="min-w-0 text-label-lg font-semibold break-words">
          {name}
        </h2>
        <StatePill state={stateOf(props.connection)} isFree={props.connection.ready.way === 'none'} />
      </div>
      {settings.length > 0 && (
        <p className="text-label break-words">{settings.map(([field, value]) => `${app.settings?.[field]?.title[language] ?? field}: ${visible(value)}`).join(' · ')}</p>
      )}
      <AccountState {...props} />
    </section>
  )
}
