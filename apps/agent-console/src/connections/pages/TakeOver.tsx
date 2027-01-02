/** Of a connection that the settings file names: an administrator takes it over, and from then on pages change it. Its secret comes along, and nobody sees it. */
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { mayConnect } from '../../http-services/address.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useSaw } from '../../ui/use-saw.ts'

interface TakeOverProps {
  area: AreaOfMe
  name: string
  held: Held
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
}

export function TakeOver({ area, name, held: { takeOver, change, from }, at, refresh }: TakeOverProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { open, send } = useSaw(change)
  if (takeOver === null || !mayConnect(area)) return null
  if (takeOver.problem !== null) {
    return (
      <p className="text-label">
        {t('connect.takeOver.not')} <span lang="en" className="wrap-anywhere">{visible(takeOver.problem)}</span>
      </p>
    )
  }
  return (
    <ReasonDialog
      label={t('connect.takeOver')}
      confirmLook="main"
      title={t('connect.takeOver.title', { name: visible(name) })}
      confirm={t('connect.takeOver.now')}
      reasonLabel={t('changes.reason')}
      onOpen={open}
      send={(reason) => send((replaces) => client('connections.take_over', { params: { area: area.id, connection: name }, body: { replaces, reason } }))}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => from === 'page'}
      said={() => t('connect.tookOver', { name: visible(name) })}
      onDone={refresh}
      goesAway
    >
      <p className="text-label">{t('connect.takeOver.more')}</p>
    </ReasonDialog>
  )
}
