/** One of two runs that stand beside each other: what is known of it, and how it went. */
import { type Picture, RunOnPicture } from '@nexgile/agent-picture'
import { useEffect, useMemo, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { type Shown, useAnswer, useNow } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { type Followed, OVER } from '../follow.ts'
import { nameOfRun } from '../name.ts'
import { useRunEvents } from '../pages/useRunEvents.ts'
import { useWords } from '../pages/useWords.ts'
import type { Times } from '../times.ts'
import type { Words } from '../words.ts'
import { pictureOfRun } from './picture-of-run.ts'
import { type RunSoFar, runSoFar, type RunTime } from './run-times.ts'

type Run = Answer<'runs.get'>
const EVERY_MS = 5_000

export interface RunSide {
  run: Shown<Run>
  followed: Followed
  /** Null: the release cannot be read any more. */
  workflow: Shown<Answer<'runs.picture'>>
}

/** The answer of both that has to be shown first: the one that failed, or the one that is not here yet. "Try again" asks for both. */
export function firstOfBoth<T>(one: Shown<T>, other: Shown<T>): Shown<T> {
  const first = one.error || (one.data === undefined && !other.error) ? one : other
  return { ...first, refresh: async () => void (await Promise.all([one.refresh(), other.refresh()])) }
}

export function useRunSide(area: string, id: string): RunSide {
  const [isOver, setOver] = useState(false)
  const params = { area, run: id }
  const run = useAnswer('runs.get', { params }, isOver ? {} : { every: EVERY_MS })
  const [followed] = useRunEvents(area, id)
  const workflow = useAnswer('runs.picture', { params }, { every: 60_000 })
  useEffect(() => setOver(run.data !== undefined && OVER.has(run.data.state) && run.data.isSettled), [run.data])
  return { run, followed, workflow }
}

/** A run whose record is all here. */
export interface ComparedSide {
  run: Run
  name: string
  /** `refund 1.8.0` */
  release: string
  words: Words
  soFar: RunSoFar
  picture: Picture
  on: RunOnPicture<RunTime>
}

export function useComparedSide(run: Run, followed: Followed, { workflow }: Answer<'runs.picture'>, times: Times): ComparedSide {
  const now = useNow()
  const words = useWords(run, followed, times)
  const { events } = followed
  const soFar = useMemo(() => runSoFar(events, words.names), [events, words])
  const picture = useMemo(() => pictureOfRun(workflow, run.workflow, soFar.index, words), [run.workflow, ...(workflow === null ? [soFar, words] : [JSON.stringify(workflow)])])
  const until = soFar.overAt === null ? now : null
  const on = useMemo(() => new RunOnPicture(picture, soFar.times, until), [picture, soFar, until])
  return { run, name: visible(nameOfRun(run)), release: `${run.package} ${run.release.version}`, words, soFar, picture, on }
}
