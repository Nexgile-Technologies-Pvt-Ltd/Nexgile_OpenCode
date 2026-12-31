/** In place of what belongs to a connection, where the area has none to this system. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { systemPath } from '../address.ts'

export function NoConnection({ area, app }: { area: string; app: Pick<AppDescription, 'id' | 'name'> }) {
  const { t } = useTexts()
  return (
    <Notice title={t('connections.none', { system: app.name })}>
      <Link to={systemPath(area, app.id, { tab: 'accounts' })} className="underline underline-offset-2">
        {t('connections.setUp.title')}
      </Link>
    </Notice>
  )
}
