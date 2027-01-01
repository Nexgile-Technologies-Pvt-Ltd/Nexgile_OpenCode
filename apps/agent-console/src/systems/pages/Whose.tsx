/** In whose name a connection works, in a few words. A file of its own, because the page of one connection shows it without the panel of a whole system. */
import { useTexts } from '../../state/console.tsx'
import type { Connected } from '../state.ts'

export function Whose({ connection: { ready: { way, isInstalled, people, actsFor } } }: { connection: Connected }) {
  const { t } = useTexts()
  if (way === 'service_account') return <span>{t('connections.whose.service_account', { count: actsFor!.length })}</span>
  if (isInstalled) return <span>{t('connections.whose.installed')}</span>
  return <span>{way === 'person' ? people ? t('connections.whose.people', { count: people }) : t('connections.whose.nobody') : t(way === 'area' ? 'connections.whose.area' : `connections.whose.${way}`)}</span>
}
