/** The computer that waits for a person, in the question itself (SBX-4): whoever is asked takes it over here, also when they may not open the run. */
import { useMemo } from 'react'
import { ComputerView } from '../../runs/pages/ComputerView.tsx'
import type { Times } from '../../runs/times.ts'
import { Words } from '../../runs/words.ts'
import { useConsole } from '../../state/console.tsx'
import type { Question } from '../words.ts'
import type { InboxPlace } from './parts.tsx'

export interface HereOnComputerProps {
  place: InboxPlace
  view: Question
  times: Times
  refresh(): Promise<void>
}

/** What it has done so far stands at the run, for those who may open it. */
const NO_EVENTS = [] as const
const NO_NAMES = { release: null, workflows: {}, steps: {}, agents: {}, tools: {}, undo: [], rules: {}, people: {}, keys: {} }

export function HereOnComputer({ place: { area, me }, view, times, refresh }: HereOnComputerProps) {
  const { texts } = useConsole()
  const words = useMemo(() => new Words(texts, NO_NAMES, times), [texts, times])
  return <ComputerView area={area} me={me.id} run={view.run.id} question={view.id} isGoing isHeld={false} events={NO_EVENTS} words={words} times={times} stop={null} ask={refresh} />
}
