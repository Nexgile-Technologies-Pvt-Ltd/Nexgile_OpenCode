/** `areas/<area>/connections`: all connections of the area. Beside the list stands the one that is open, where the window has room for both. */
import { type ReactNode, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { mayConnect } from '../../http-services/address.ts'
import { Waiting } from '../../mcp/pages/ServerList.tsx'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { type ConsolePageProps, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { LinkButton } from '../../ui/Link.tsx'
import { useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { useIsWide } from '../../ui/use-is-wide.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { addPath, cameFrom, connectionsPath, onePath } from '../address.ts'
import type { Listed } from '../kinds.ts'
import { KeepsTyped, type TypedNow } from '../typed.ts'
import { BackToAll } from './AddConnection.tsx'
import { ConnectionList, useLines } from './ConnectionList.tsx'
import { InPanel } from './Frame.tsx'

/** The list stands there before the code for the one that is open. */
const ONE = { path: 'connections/one', load: async () => (await import('./OneConnection.tsx')).OneConnection }
const NONE: readonly Listed[] = []
/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10
/** From this width on, a list and a form fit beside each other. */
const BESIDE = 1200
/** A person who writes does not want a new address with each letter, and a browser takes only a hundred of them in half a minute. */
const WRITTEN_MS = 400

interface AllConnectionsProps extends Pick<ConsolePageProps, 'area' | 'me'> {
  /** The one that is open. */
  name: string | null
  /** The way to the other lists of this page. */
  lists: ReactNode
}

export function AllConnections({ area, me, name, lists }: AllConnectionsProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const place = usePlace()
  const known = useAnswer('connections.list', { params: { area: area.id } })
  const isWide = useIsWide(BESIDE)
  const all = known.data?.connections ?? NONE
  const mayOpen = maySee({ needs: 'connections.get' }, area.roles)
  const open = mayOpen ? name : null

  const [find, setFind] = useState(() => address.query().get('find') ?? '')
  // the button "back", or the link to this page in the navigation. The address knows no space at the end, so whoever pauses between two words keeps theirs
  useEffect(() => {
    const there = address.query().get('find') ?? ''
    setFind((now) => (now.trim() === there ? now : there))
  }, [address, place])
  const path = name === null ? connectionsPath(area.id, find.trim()) : onePath(area.id, name, find.trim(), cameFrom(area.id, address.query())?.back)
  useEffect(() => {
    const timer = setTimeout(() => `/${path}` !== address.here() && address.go(path, { replace: true }), WRITTEN_MS)
    return () => clearTimeout(timer)
  }, [address, path])
  const wanted = useDeferredValue(find)
  const lines = useLines(all, wanted)
  const isLong = useIsLong(find !== '' || all.length > FEW)
  useHeard(() => (known.data && wanted.trim() !== '' ? (lines.length === 0 ? t('connect.list.nothing') : t('connect.list.count', { count: lines.length })) : ''), { when: wanted.trim() })

  const back = <BackToAll area={area.id} find={find.trim()} />
  const typed = useMemo((): TypedNow => new Map(), [area.id, open])
  const one = open !== null && (
    <KeepsTyped value={typed}>
      <OpenPage key={open} page={ONE} area={area} me={me} name={open} all={known} above={isWide ? null : back} list={connectionsPath(area.id, find.trim())} />
    </KeepsTyped>
  )
  if (one && !isWide) return one
  const mayAdd = mayConnect(area)
  // an administrator without the button reads why, and where to turn it on. The page of one connection says it itself
  const isClosed = !mayAdd && one === false && known.data !== undefined && maySee({ needs: 'connections.save' }, area.roles)
  const list = lines.length === 0 ? <Notice>{t('connect.list.nothing')}</Notice> : <ConnectionList area={area.id} lines={lines} open={open} find={find.trim()} mayOpen={mayOpen} />
  return (
    <Page
      title={t('connections.title')}
      open={open === null ? null : visible(open)}
      above={lists}
      known={known}
      actions={
        mayAdd && (
          <LinkButton look="main" to={addPath(area.id)}>
            <span aria-hidden>+&nbsp;</span>
            {t('connect.add')}
          </LinkButton>
        )
      }
    >
      <p className="-mt-3 mb-4 max-w-4xl text-secondary sm:-mt-6">{t('connect.list.about')}</p>
      <div className="space-y-4">
        {area.features?.includes('settings') && maySee({ needs: 'settings.list' }, area.roles) && <Waiting area={area.id} />}
        {isClosed && (
          <Notice title={all.length === 0 ? t('connect.list.none') : undefined}>
            <SettingsOff area={area} says="connect.closed.off" />
          </Notice>
        )}
        {all.length === 0 && one === false ? (
          !isClosed && <Notice title={t('connect.list.none')}>{t(mayAdd ? 'connect.list.none.add' : 'connect.list.none.wait')}</Notice>
        ) : (
          <div className={isWide && mayOpen ? 'grid grid-cols-[minmax(0,7fr)_minmax(0,8fr)] items-start gap-4' : ''}>
            <div className="min-w-0 space-y-4">
              {isLong && (
                <label className="block text-label sm:max-w-80">
                  <span className="mb-1 block text-secondary">{t('connect.list.find')}</span>
                  <input type="search" value={find} maxLength={200} onChange={(event) => setFind(event.target.value)} className={FIELD} />
                </label>
              )}
              {list}
            </div>
            {isWide && mayOpen && (one ? <InPanel>{one}</InPanel> : <p className="rounded-lg border border-dashed px-4 py-6 text-center text-label text-secondary">{t('connect.list.choose')}</p>)}
          </div>
        )}
      </div>
    </Page>
  )
}
