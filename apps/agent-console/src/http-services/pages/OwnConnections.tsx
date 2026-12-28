/** On the page with the catalogue: what the area is connected with that is no system of the catalogue, such as a service of the company itself. */
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { databasePath } from '../../databases/address.ts'
import { httpPath } from '../address.ts'

type Listed = Answer<'connections.list'>['connections'][number]

const KINDS: Readonly<Record<string, TextKey>> = { a2a: 'connect.kind.a2a', http: 'connect.kind.http', sql: 'connect.kind.sql', mcp: 'connect.kind.mcp', sharepoint: 'connect.kind.sharepoint', servicenow: 'connect.kind.servicenow', worker: 'connect.kind.worker' }

export function OwnConnections({ area, connections, find }: { area: AreaOfMe; connections: readonly Listed[]; find: string }) {
  const { t } = useTexts()
  // where servers and agents of other platforms have a list of their own, they are there
  const elsewhere = (['a2a', 'mcp'] as const).filter((feature) => isHere({ feature }, area))
  const own = connections.filter(({ ready, kind }) => ready === undefined && !elsewhere.some((one) => one === kind))
  const wanted = find.trim().toLowerCase()
  const some = own.filter(({ name }) => name.includes(wanted))
  if (some.length === 0) return null
  const mayOpen = maySee({ needs: 'connections.get' }, area.roles)
  const pageOf = (kind: string, name: string): string | null => (!mayOpen ? null : kind === 'http' ? httpPath(area.id, name) : kind === 'sql' ? databasePath(area.id, name) : null)
  return (
    <section aria-labelledby="own-connections" className="mb-6">
      <h2 id="own-connections" className="mb-2 text-title">
        {t('connect.own')}
      </h2>
      <ul className="max-w-4xl divide-y divide-subtle rounded-lg border bg-paper">
        {some.map(({ name, kind, secret, pausedAt }) => ({ name, kind, secret, pausedAt, page: pageOf(kind, name) })).map(({ name, kind, secret, pausedAt, page }) => (
          <li key={name} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1.5 text-label [contain-intrinsic-size:auto_2.75rem] [content-visibility:auto]">
            {page !== null ? (
              <Link to={page} className="inline-flex min-h-8 min-w-0 items-center font-semibold wrap-anywhere underline underline-offset-2 pointer-coarse:min-h-11">
                {visible(name)}
              </Link>
            ) : (
              <span className="min-w-0 font-semibold wrap-anywhere">{visible(name)}</span>
            )}
            <span className="text-secondary">{Object.hasOwn(KINDS, kind) ? t(KINDS[kind]!) : visible(kind)}</span>
            {pausedAt !== null && <Pill>{t('connections.state.paused')}</Pill>}
            {secret?.source === 'stored' && secret.kept === null && <Pill tone="bad">{t('connect.own.noSecret')}</Pill>}
          </li>
        ))}
      </ul>
    </section>
  )
}
