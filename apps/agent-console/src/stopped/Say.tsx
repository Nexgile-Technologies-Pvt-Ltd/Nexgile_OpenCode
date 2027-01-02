/** The two things that a person says about cases at a stop: that they go on, and how, or that somebody has done them by hand. */
import { useState } from 'react'
import { ApiError } from '../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { Notice } from '../ui/Notice.tsx'
import { type Failure, ReasonDialog } from '../ui/ReasonDialog.tsx'
import type { StoppedList } from './paths.ts'
import { todayWords, VersionWays, Ways } from './VersionWays.tsx'
import { type AtStop, MOST_TICKED } from './words.ts'

interface SayProps {
  area: string
  page: AtStop
  list: StoppedList
  refresh(): Promise<void>
  at: number | null
  onDone(): void
}

/** No answer came. What was done is in the list no more, or has a word behind it, so the Runtime is asked for these alone. */
function useUnsure({ area, page, list }: Pick<SayProps, 'area' | 'page' | 'list'>, runs: readonly string[]) {
  const [isUnsure, setUnsure] = useState(false)
  const there = useAnswer('stops.cases', { params: { area, stop: page.stop.stopId }, query: { list, run: runs.join(','), limit: MOST_TICKED } }, { waits: !isUnsure || runs.length === 0, every: 5_000 })
  const watched = (send: () => Promise<unknown>) => async (): Promise<void> => {
    setUnsure(false)
    try {
      await send()
    } catch (error) {
      setUnsure(!(error instanceof ApiError))
      throw error
    }
  }
  return { there, watched }
}

function useFailed(): (failure: Failure) => React.ReactNode {
  const { t } = useTexts()
  return ({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'stopped.unsure')}</Notice>)
}

/** `old`: so many of them began with another version than new ones take. */
export function GoOn({ area, page, list, refresh, at, onDone, which, count, old }: SayProps & { which: readonly string[] | 'all'; count: number; old: number }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const failed = useFailed()
  const holds = page.holds === 'all'
  const canPass = holds && page.stop.covers !== 'runtime'
  const [when, setWhen] = useState<'now' | 'waits'>('now')
  const [release, setRelease] = useState<'today' | 'same'>('today')
  const runs = which === 'all' ? [] : which
  const { there, watched } = useUnsure({ area, page, list }, runs)
  const passes = !holds || (canPass && when === 'now')
  const send = (reason: string): Promise<void> =>
    watched(() => client('stops.cases_go', { params: { area, stop: page.stop.stopId }, body: { list, ...(which === 'all' ? { all: true as const } : { runs: [...which] }), release: old > 0 ? release : 'same', passes, reason } }))()
  return (
    <ReasonDialog
      look={which === 'all' ? undefined : 'main'} confirmLook="main" label={t(which === 'all' ? `stopped.go.all.${list}` : `stopped.go.${list}`, { count })} title={t(`stopped.go.title.${list}`, { count })} confirm={t('stopped.go.now')}
      reasonLabel={t('stopped.go.why')} isForm at={which === 'all' ? at : there.at} refresh={() => void Promise.all([...(which === 'all' ? [] : [there.refresh()]), refresh()])}
      onOpen={() => { setWhen(which === 'all' && list === 'waiting' && canPass ? 'waits' : 'now'); setRelease('today') }} send={send}
      // each of them is gone from the list, or has a word of somebody behind it
      hasArrived={() => which !== 'all' && there.data !== undefined && there.data.cases.every(({ said }) => said !== null && said.state !== 'not_possible')}
      said={() => t('stopped.go.done', { count })} failed={failed}
      onDone={() => { void refresh(); onDone() }}
    >
      {canPass && (
        <Ways<'now' | 'waits'>
          legend={t('stopped.when')} value={when} onChange={setWhen}
          of={[{ value: 'now', text: t('stopped.when.now'), more: t('stopped.when.now.more') }, { value: 'waits', text: t('stopped.when.waits'), more: t('stopped.when.waits.more') }]}
        />
      )}
      {!canPass && <p className="text-label">{t(holds ? 'stopped.when.waits.more' : 'stopped.when.over')}</p>}
      {old > 0 && page.today.length > 0 && <VersionWays value={release} version={todayWords(page)} onChange={setRelease} />}
      {list === 'late' && <p className="text-label text-secondary">{t('stopped.go.late')}</p>}
    </ReasonDialog>
  )
}

export function ByHand({ area, page, list, refresh, runs, onDone }: SayProps & { runs: readonly string[] }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const failed = useFailed()
  const { there, watched } = useUnsure({ area, page, list }, runs)
  return (
    <ReasonDialog
      label={t('stopped.hand')} title={t('stopped.hand.title', { count: runs.length })} confirm={t('stopped.hand.now')} reasonLabel={t('stopped.hand.why')} at={there.at}
      refresh={() => void Promise.all([there.refresh(), refresh()])} send={(reason) => watched(() => client('stops.cases_by_hand', { params: { area, stop: page.stop.stopId }, body: { runs: [...runs], reason } }))()}
      hasArrived={() => there.data !== undefined && there.data.cases.length === 0} said={() => t('stopped.hand.done', { count: runs.length })} failed={failed}
      onDone={() => { void refresh(); onDone() }}
    >
      <p className="text-label">{t('stopped.hand.what')}</p>
    </ReasonDialog>
  )
}
