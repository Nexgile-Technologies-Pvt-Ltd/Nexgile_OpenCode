/**
 * `connections/new-connection`: what agents should work with, and then the form for it. `?kind=servicenow` is the form of one kind, `?kind=app&app=todoist` that of
 * a ready system, and `?from=finance-tests/shop` a copy of a connection of another area, without its secret.
 */
import type { ReactNode } from 'react'
import { databasePath } from '../../databases/address.ts'
import { mayConnect } from '../../http-services/address.ts'
import { newServerPath } from '../../mcp/address.ts'
import { agentPath } from '../../other-agents/address.ts'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { cataloguePath } from '../../systems/address.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { addPath, connectionsPath } from '../address.ts'
import { kindName } from '../kind-names.ts'
import { kindMore } from '../kinds.ts'

const DATABASE = { path: 'connections/new/database', load: async () => (await import('../../databases/pages/NewDatabase.tsx')).NewDatabase }
const KIND = { path: 'connections/new/kind', load: async () => (await import('./NewConnection.tsx')).OfKind }
const DOCUMENTS = { path: 'connections/new/documents', load: async () => (await import('./NewDocumentSystem.tsx')).NewDocumentSystem }
const APP = { path: 'connections/new/app', load: async () => (await import('./NewApp.tsx')).NewApp }
const COPY = { path: 'connections/new/copy', load: async () => (await import('./NewConnection.tsx')).Copied }

export function AddConnection({ area, me, rest: [part] }: ConsolePageProps) {
  const { address } = useConsole()
  usePlace()
  const query = address.query()
  const from = query.get('from')
  const above = <BackToAll area={area.id} />
  if (!mayConnect(area)) return <Closed area={area} above={above} />
  if (from !== null) return <OpenPage key={from} page={COPY} from={from} {...{ area, me, above }} />
  if (part === 'new-database') return <OpenPage page={DATABASE} {...{ area, me, above }} />
  const kind = part === 'new-http' ? 'http' : query.get('kind')
  if (kind === null) return <Choose area={area} above={above} />
  if (kind === 'document_system') return <OpenPage page={DOCUMENTS} {...{ area, me, above }} />
  return kind === 'app' ? <OpenPage key={query.get('app')} page={APP} app={query.get('app')} {...{ area, me, above }} /> : <OpenPage key={kind} page={KIND} kind={kind} app={null} {...{ area, me, above }} />
}

export function BackToAll({ area, find }: { area: string; find?: string }) {
  const { t } = useTexts()
  return (
    <Link to={connectionsPath(area, find)} className="mb-2 inline-flex min-h-8 items-center gap-1 text-label text-secondary underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t('connect.back')}
    </Link>
  )
}

function Closed({ area, above }: { area: AreaOfMe; above: ReactNode }) {
  const { t } = useTexts()
  return (
    <Page title={t('connect.add')} of={t('connections.title')} above={above}>
      <Notice>{t(maySee({ needs: 'connections.save' }, area.roles) ? 'connect.closed.off' : 'connect.closed')}</Notice>
    </Page>
  )
}

export const About = ({ children }: { children: ReactNode }) => <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{children}</p>

/** What people look for first stands first. A kind that this page does not know yet comes behind them, with the name that the settings have for it. */
const IN_ORDER = ['app', 'http', 'sql', 'document_system', 'mcp', 'a2a', 'servicenow', 'sharepoint', 'git', 'web', 'sftp', 'worker']

export function Choose({ area, above }: { area: AreaOfMe; above: ReactNode }) {
  const { t } = useTexts()
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const known = new Set<string>(forms.data?.forms.map(({ kind }) => kind))
  // each of these has a switch of its own
  const isOff = (kind: string): boolean => (kind === 'mcp' || kind === 'a2a' || kind === 'web') && !isHere({ feature: kind }, area)
  const kinds = [...IN_ORDER.filter((kind) => known.has(kind) || kind === 'a2a'), ...[...known].filter((kind) => !IN_ORDER.includes(kind))].filter((kind) => !isOff(kind))
  const pathOf = (kind: string): string =>
    kind === 'app' ? cataloguePath(area.id) : kind === 'sql' ? databasePath(area.id, null) : kind === 'mcp' ? newServerPath(area.id) : kind === 'a2a' ? agentPath(area.id, null) : addPath(area.id, { kind })
  return (
    <Page title={t('connect.add')} of={t('connections.title')} above={above} known={forms}>
      <About>{t('connect.add.what')}</About>
      <ul className="grid max-w-5xl grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
        {kinds.map((kind) => (
          <li key={kind} className="relative rounded-xl border bg-paper px-4 py-3 hover:bg-fill-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2">
            <Link to={pathOf(kind)} className="font-semibold break-words after:absolute after:inset-0 focus-visible:outline-none">
              {kind === 'app' ? t('connect.add.app') : kindName(t, kind)}
            </Link>
            {kindMore(kind) && <p className="mt-1 text-label text-secondary">{t(kindMore(kind)!)}</p>}
          </li>
        ))}
      </ul>
    </Page>
  )
}
