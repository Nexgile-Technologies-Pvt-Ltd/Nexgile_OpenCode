/** The way back (KNW-4): the facts lie only in the database of the Runtime again, and what was written into the Neo4j is taken away there. */
import { useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { Proposal } from '../../settings/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import type { Look } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import type { GraphNow } from '../graph.ts'
import { Refused } from './Refused.tsx'

export interface MoveFactsProps {
  area: string
  base: string
  me: string
  now: GraphNow
  /** Of its connection, for another administrator to agree with. */
  waits: Proposal | undefined
  /** The id of the text that says so. */
  waitsText: string
  at: number | null
  refresh(): void
  /** `facts`: what agents may read of the graph of the company stays open. `all`: nothing goes there any more. */
  what: 'facts' | 'all'
  look?: Look
}

/** A test comes before it, where something of the connection stays. */
const TAKES = { timeoutMs: 90_000 }

export function MoveFacts({ area, base, me, now, waits, waitsText, at, refresh, what, look = 'usual' }: MoveFactsProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [leave, setLeave] = useState(false)
  const done = useRef<'changed' | 'goes' | 'waits' | null>(null)
  const { settings = {}, change = null } = now.now ?? {}
  const { keeps, reads, base: _, ...place } = settings as Record<string, unknown>
  const params = { area, base }
  const saw = useSaw(change)
  const stays = what === 'facts' && reads !== undefined
  const isAway = now.state !== null && now.state.problem !== null
  const send = async (reason: string): Promise<void> => {
    done.current = stays
      ? (await saw.send((replaces) => client('knowledge_facts.save_graph', { params, body: { settings: { ...place, reads }, secret: null, replaces, reason } }, TAKES))).state
      : (await saw.send((replaces) => client('knowledge_facts.take_graph_away', { params, body: { replaces, reason, leave } }, TAKES))).state
  }
  const isElsewhere = (error: Failure['error']): boolean => error instanceof ApiError && error.reason === 'test_failed'
  return (
    <ReasonDialog
      label={t(what === 'facts' ? 'bases.graph.here' : 'bases.graph.disconnect')}
      look={look}
      offBecause={waits ? waitsText : null}
      title={t(what === 'facts' ? 'bases.graph.here.title' : 'bases.graph.disconnect.title', { title: now.title })}
      confirm={t(what === 'facts' ? 'bases.graph.here' : 'bases.graph.disconnect')}
      confirmLook="danger"
      reasonLabel={t('changes.reason')}
      onOpen={() => {
        saw.open()
        done.current = null
        setLeave(false)
      }}
      send={send}
      failed={(failure) =>
        isElsewhere(failure.error) ? (
          <Notice kind="bad" title={t('bases.graph.refused.test')}>
            <p lang="en" className="wrap-anywhere">
              {visible(failure.error!.message)}
            </p>
          </Notice>
        ) : (
          <Refused failure={failure} />
        )
      }
      refresh={refresh}
      at={at}
      hasArrived={({ reason }) => now.state?.state === 'goes' || now.now === null || (stays && !('keeps' in now.now.settings)) || (waits?.by.id === me && waits.reason === reason)}
      said={() => t(done.current === 'waits' || waits ? 'changes.said.waits' : done.current === 'goes' || stays ? 'bases.graph.here.said' : 'bases.graph.disconnect.said')}
      onDone={refresh}
      goesAway
    >
      <div className="space-y-3 text-label">
        <ul className="list-disc space-y-1 ps-5">
          {keeps !== undefined && <li>{t('bases.graph.here.meanwhile')}</li>}
          {keeps !== undefined && !leave && <li>{t('bases.graph.here.ours')}</li>}
          <li>{t('bases.graph.here.theirs')}</li>
          {reads !== undefined && <li>{t(stays ? 'bases.graph.here.reads' : 'bases.graph.disconnect.reads')}</li>}
        </ul>
        {/* without the connection nobody could take them away any more, so only a person can say so */}
        {keeps !== undefined && !stays && isAway && <Tick field="leave" label={t('bases.graph.leave')} hint={t('bases.graph.leave.more', { prefix: (keeps as { prefix: string }).prefix })} error={null} isOn={leave} set={setLeave} />}
      </div>
    </ReasonDialog>
  )
}
