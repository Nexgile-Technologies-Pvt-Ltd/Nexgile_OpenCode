/** `connections/new-mcp`: an administrator looks at a server, chooses what of it agents may use, and saves the connection. */
import { useState } from 'react'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { serverPath, serversPath } from '../address.ts'
import type { Servers } from '../words.ts'
import { ServerForm } from './ServerForm.tsx'

export function AddServer({ area, known }: { area: AreaOfMe; known: Shown<Servers> }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [waits, setWaits] = useState<string | null>(null)
  const focusOn = useFocusAfterDrawing()
  return (
    <>
      <BackToList area={area.id} />
      <Page title={t('mcp.add')} known={known}>
        <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('mcp.add.more')}</p>
        {known.data &&
          (known.data.canSave ? (
            waits === null ? (
              <ServerForm
                area={area}
                known={known}
                servers={known.data}
                connection={null}
                mayChange
                onSaved={({ name, state }) => {
                  if (state === 'changed') return address.go(serverPath(area.id, name), { replace: true, isByPerson: true })
                  setWaits(name)
                  focusOn(() => document.querySelector<HTMLElement>('main h1'))
                }}
              />
            ) : (
              <div className="max-w-3xl space-y-4">
                <Notice title={t('changes.said.waits')}>
                  <p>{t('mcp.waits.more', { name: waits })}</p>
                </Notice>
                <div className="flex flex-wrap gap-3">
                  <LinkButton to={areaPath(area.id, 'changes')}>{t('mcp.changes')}</LinkButton>
                  <LinkButton to={serversPath(area.id)}>{t('connections.servers')}</LinkButton>
                </div>
              </div>
            )
          ) : (
            <Notice><SettingsOff area={area} says="mcp.onlyFile" /></Notice>
          ))}
      </Page>
    </>
  )
}

/** The way back to the list, above the heading. */
export function BackToList({ area }: { area: string }) {
  const { t } = useTexts()
  return (
    <p className="mb-2 text-label">
      <Link to={serversPath(area)} className="inline-flex min-h-6 items-center text-secondary underline-offset-2 hover:underline pointer-coarse:min-h-11">
        ← {t('connections.servers')}
      </Link>
    </p>
  )
}
