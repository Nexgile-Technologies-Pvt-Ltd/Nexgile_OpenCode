/** Asks models the questions of a test, each when somebody wants it, and says how it went. What came of it stays while the person looks at another page. */
import { useEffect, useRef, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf } from '../../state/lost.ts'
import { visible } from '../../ui/outside.ts'
import { type LookedAt, resultOf } from './makers.ts'
import type { AllTried, Tried } from './MakerModels.tsx'

/** What a maker has said, and how the tests of its models went. */
export interface FoundAtMaker {
  looked: LookedAt
  tried: AllTried
}
const kept = new Map<string, FoundAtMaker>()
/** By the area and the name of the connection. */
export const foundAt = (area: string, connection: string): FoundAtMaker | null => kept.get(`${area}/${connection}`) ?? null
export const keepFound = (area: string, connection: string, found: FoundAtMaker): void => void kept.set(`${area}/${connection}`, found)

const NOTHING: AllTried = new Map()

export function useTries(first: AllTried = NOTHING) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const [tried, setTried] = useState(first)
  /** What was asked before somebody typed another key or another address says nothing about this one. */
  const round = useRef(0)
  const isThere = useRef(true)
  const running = useRef(new Set<string>())
  useEffect(() => {
    isThere.current = true
    return () => void (isThere.current = false)
  }, [])
  const test = async (model: string, ask: () => Promise<Tried>): Promise<Tried | null> => {
    if (running.current.has(model)) return null
    const its = round.current
    running.current.add(model)
    const set = (one: Tried): void => setTried((before) => new Map(before).set(model, one))
    set({ state: 'running' })
    voice.say(t('models.makers.said.runs', { model: visible(model) }))
    const answer = await ask().catch((error: unknown): Tried => ({ state: 'failed', error: failureOf(error) }))
    if (round.current !== its) return null
    running.current.delete(model)
    if (!isThere.current) return answer
    set(answer)
    const { good, count } = answer.state === 'over' && answer.problem === null ? resultOf(answer.lines) : { good: 0, count: 0 }
    voice.say(count > 0 ? t('models.makers.said.over', { model: visible(model), good, count }) : t('models.makers.said.failed', { model: visible(model) }))
    return answer
  }
  const clear = (): void => {
    round.current++
    running.current.clear()
    setTried(NOTHING)
  }
  return { tried, test, clear }
}
