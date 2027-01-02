/** What somebody does with the memory about them, on their own page and beside the list of an area. */
import { useRef } from 'react'
import { addressOf, type Answer } from '../../api/client.ts'
import type { Texts } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { FileMenu } from '../../ui/FileMenu.tsx'
import { visible } from '../../ui/outside.ts'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { begunText } from '../words.ts'
import { NotDone } from './entry.tsx'

export type Mine = Answer<'my_memory.list'>

/** How many entries there are, and of how many agents. Programs are none of these. */
export const countText = ({ t }: Pick<Texts, 't'>, { count, agents }: Pick<Mine, 'count' | 'agents'>, name: string): string =>
  [t('memories.mine.count', { count, name: visible(name) }), ...(agents > 0 ? [t('memories.mine.agents', { count: agents })] : [])].join(' ')

/** Everything that the pages of the list show, in one file. */
export function SaveMine({ area }: { area: string }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const href = (format: 'markdown' | 'json'): string => address.base + addressOf('my_memory.export', { area }, { format, language })
  return <FileMenu label={t('memories.mine.save')} files={[{ href: href('markdown'), name: t('memories.mine.save.text') }, { href: href('json'), name: t('memories.mine.save.json') }]} />
}

export function DeleteMine({ area, mine, at, refresh, goesAway }: { area: string; mine: Pick<Mine, 'count' | 'held' | 'objectedAt'>; at: number | null; refresh(): void; goesAway: true | (() => HTMLElement | null) }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const begun = useRef<Answer<'my_memory.delete'> | null>(null)
  return (
    <ReasonDialog
      label={t('memories.mine.delete')}
      confirmLook="danger"
      title={t('memories.mine.delete.title')}
      confirm={t('memories.mine.delete.now')}
      reasonLabel={null}
      send={() => client('my_memory.delete', { params: { area } }).then((answer) => (begun.current = answer))}
      failed={(failure: Failure) => <NotDone failure={failure} />}
      refresh={refresh}
      at={at}
      said={() => (begun.current ? begunText(texts, begun.current) : t('memories.mine.gone'))}
      onDone={refresh}
      goesAway={goesAway}
    >
      <p className="text-label">{t(mine.objectedAt === null ? 'memories.mine.delete.more' : 'memories.mine.delete.objected', { count: mine.count - mine.held })}</p>
      {mine.held > 0 && <p className="text-label">{t('memories.held.stays')}</p>}
    </ReasonDialog>
  )
}
