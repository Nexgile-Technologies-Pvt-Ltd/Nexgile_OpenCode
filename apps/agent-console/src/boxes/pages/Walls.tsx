/** What stands between a program and the server, in the ways that there are, and which one is in use here. */
import { useTexts } from '../../state/console.tsx'
import type { State } from '../standing.ts'
import { Row, Table } from './Table.tsx'

const LOOKS = { good: 'bg-success-tint', weak: 'bg-info-tint', bad: 'bg-destructive-tint', none: 'bg-fill-selected' } as const

export function Walls({ way }: { way: State['way'] }) {
  const { t } = useTexts()
  const mark = (look: keyof typeof LOOKS, text: string) => <span className={`me-2 mb-1 inline-block rounded-2xl px-2.5 py-0.5 text-label font-medium ${LOOKS[look]}`}>{text}</span>
  const columns = [t('box.walls.where'), t('box.walls.here')]
  return (
    <Table id="box-walls" title={t('box.walls')} columns={[t('box.walls.way'), ...columns]}>
      <Row name={t('box.walls.gvisor')} columns={columns} cells={[t('box.walls.gvisor.where'), way === 'gvisor' ? mark('good', t('box.walls.inUse')) : mark('none', t('box.walls.gvisor.for'))]} />
      <Row name={t('box.walls.container')} columns={columns} cells={[t('box.walls.container.where'), <>{way === 'container' && mark('good', t('box.walls.inUse'))}{mark('weak', t('box.walls.container.for'))}</>]} />
      <Row name={t('box.walls.none')} columns={columns} cells={[way === null ? t('box.walls.none.now') : null, mark('bad', t('box.walls.none.then'))]} />
    </Table>
  )
}
