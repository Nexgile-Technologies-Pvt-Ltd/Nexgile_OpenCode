/** What code in a box can do, and what a program of the Runtime itself tried from the inside on this server. */
import type { ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { momentIn } from '../../ui/time.ts'
import { aboutOf, megabytes, triedName, type State, type Trial } from '../standing.ts'
import { Row, Table } from './Table.tsx'

export function Trials({ state: { limits, trials, triedAt }, timeZone }: { state: State; timeZone: string }) {
  const { t, language } = useTexts()
  const names = (tried: readonly string[]): string => tried.map((what) => { const name = triedName(what); return name ? t(`box.tried.${name}`) : visible(what) }).join(', ')
  const tried = (about: Trial['about']): ReactNode => {
    const { refused, open } = aboutOf(trials, about)
    return (
      <>
        {open.length > 0 && <strong className="block font-semibold text-destructive">{t('box.open', { what: names(open) })}</strong>}
        {refused.length > 0 && names(refused)}
      </>
    )
  }
  const { seconds, memory, disk, processes } = limits
  return (
    <Table id="box-can" title={t('box.can')} columns={[t('box.can.about'), t('box.can.allowed'), t('box.can.refused')]}>
      <Row name={t('box.can.network')} cells={[t('box.can.network.allowed'), tried('network')]} columns={[t('box.can.allowed'), t('box.can.refused')]} />
      <Row name={t('box.can.files')} cells={[t('box.can.files.allowed', { size: megabytes(disk) }), tried('files')]} columns={[t('box.can.allowed'), t('box.can.refused')]} />
      <Row name={t('box.can.time')} cells={[t('box.can.time.allowed', { seconds, memory: megabytes(memory) }), t('box.can.time.refused', { processes })]} columns={[t('box.can.allowed'), t('box.can.refused')]} />
      <Row name={t('box.can.rights')} cells={[t('box.can.never'), tried('rights')]} columns={[t('box.can.allowed'), t('box.can.refused')]} />
      <Row name={t('box.can.secrets')} cells={[t('box.can.never'), tried('secrets')]} columns={[t('box.can.allowed'), t('box.can.refused')]} />
      {triedAt !== null && <p className="px-4 py-3 text-label text-secondary">{t('box.triedAt', { at: momentIn(language, Date.parse(triedAt), timeZone) })}</p>}
    </Table>
  )
}
