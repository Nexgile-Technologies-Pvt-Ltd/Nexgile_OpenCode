/** What the page of a hosted Runtime shows about its copies and its versions once it has worked (RDY-7). It reads them by itself, and more often while something is under way. */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioHosted, StudioHostedCopies, StudioHostedLook } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../../shell/LoadingState'
import { Problem } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { focusLater } from '../../meanwhile'
import { BackupsCard, type RestoreStep } from './BackupsCard'
import { AskDialog, NowDialog, RestoreDialog, WindowDialog } from './dialogs'
import { UpdatesCard } from './UpdatesCard'
import { lookAgainAfter } from './words'

/** The copies of the Runtime as they are now, and what an action said about them. */
export function useCopies(client: StudioClient, orgId: string) {
  const read = useCallback((signal: AbortSignal) => client.call('studio.hosted.copies', { params: { orgId } }, { signal }), [client, orgId])
  const answer = useRead(read)
  const { value, error } = useKeptAnswer(answer)
  // what an action answered is newer than what was read before it
  const [said, setSaid] = useState<{ over: unknown; copies: StudioHostedCopies } | null>(null)
  const copies = said && said.over === value ? said.copies : value
  usePeriodicRefresh(() => {
    if (!answer.reading) answer.again()
  }, lookAgainAfter(copies))
  const onCopies = (next: StudioHostedCopies) => {
    setSaid({ over: value, copies: next })
    answer.again()
  }
  return { copies, error, reading: answer.reading, again: answer.again, onCopies }
}

export interface CopiesColumnProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  hosted: StudioHosted
  may: StudioHostedLook['may']
  /** Something began that the rest of the page shows too. */
  onMoved(): void
}

export function CopiesColumn({ client, orgId, orgSlug, hosted, may, onMoved }: CopiesColumnProps) {
  const { t } = useTranslation()
  const { copies, error, reading, again, onCopies } = useCopies(client, orgId)
  const [open, setOpen] = useState<RestoreStep | 'window' | 'now' | null>(null)
  const column = useRef<HTMLDivElement>(null)
  const works = hosted.state === 'ready'
  const isThere = works || hosted.state === 'changing'
  const close = () => setOpen(null)
  const common = copies && {
    client, orgId, orgSlug, copies, onClose: close,
    onCopies: (next: StudioHostedCopies) => {
      // the button that was pressed is often gone afterwards
      const focus = focusLater()
      onCopies(next)
      onMoved()
      requestAnimationFrame(() => focus(column.current?.querySelector<HTMLElement>('section:not([hidden]) h2')))
    },
  }
  return (
    <div ref={column} className="flex min-w-0 flex-col gap-4" data-hosted-copies={copies ? '' : undefined}>
      {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
      {!copies && error === null && <LoadingRows label={t('studio.hosted.copies.loading')} />}
      {copies && (
        <>
          <BackupsCard copies={copies} orgSlug={orgSlug} mayAsk={may.order && works} mayOrder={may.order && isThere} onStep={setOpen} />
          <UpdatesCard copies={copies} mayChoose={may.manage && isThere} mayHurry={may.order && works} onWindow={() => setOpen('window')} onNow={() => setOpen('now')} />
        </>
      )}
      {common && open === 'ask' && <AskDialog {...common} />}
      {common && open !== null && open !== 'ask' && open !== 'window' && open !== 'now' && common.copies.restore && <RestoreDialog {...common} step={open} />}
      {common && open === 'window' && <WindowDialog {...common} />}
      {common && open === 'now' && common.copies.update && <NowDialog {...common} />}
    </div>
  )
}
