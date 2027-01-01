/** RPO-16: what the pages of **Compare systems** share. */
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import type { ComparedFeature, ComparedProject } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { useLastWords } from '../hooks/last-words'
import { featurePath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { AT_WORK_MS, compareProblem } from './model'

export const LINK = 'underline underline-offset-2 hover:text-accent'
export const BADGE = 'inline-flex w-fit shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm'

/** A feature's title, as a link to its document where that has an address, with its project before it. */
export function FeatureOf({ orgSlug, project, feature, named = true }: { orgSlug: string; project: ComparedProject; feature: Pick<ComparedFeature, 'name' | 'title'>; named?: boolean }) {
  const title = <span {...nameProps(feature.title, 160)} dir="auto" />
  return (
    <span className="min-w-0 wrap-anywhere">
      {named && <span className="text-foreground/70"><span {...nameProps(project.name, 80)} dir="auto" />: </span>}
      {feature.name ? <ShellLink href={featurePath(orgSlug, project.key, feature.name)} className={`font-medium ${LINK}`}>{title}</ShellLink> : <span className="font-medium">{title}</span>}
    </span>
  )
}

/**
 * A press that counts once: what a button did can put another one under the pointer, and the second click of a double click
 * is not meant for that one.
 */
export const once = (press: () => void) => (event: MouseEvent) => {
  if (event.detail < 2) press()
}

type Problem = SpecsProblem & { stale?: boolean }

/** One request at a time, and the words of its refusal; nothing is set once the page is left. */
export function usePress(onStale: () => void, describe: (error: unknown) => Problem = compareProblem) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const { open, failed } = useLastWords()
  async function press(send: () => Promise<void>): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    failed(null)
    try {
      await send()
    } catch (error) {
      const found = describe(error)
      failed(found, error)
      if (!open.current) return
      setProblem(found)
      if (found.stale || found.notAllowed) onStale()
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, press }
}

/** Reads something and keeps it: `load` again shows the old value until the new one is there. `key` names what is read. */
export function useRead<T>(key: string, ask: () => Promise<T>, describe: (error: unknown) => Problem = compareProblem) {
  const [state, setState] = useState<{ key: string; value: T | null; problem: Problem | null }>({ key, value: null, problem: null })
  const round = useRef(0)
  const latest = useRef({ ask, describe })
  latest.current = { ask, describe }
  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const value = await latest.current.ask()
      if (mine === round.current) setState({ key, value, problem: null })
    } catch (error) {
      if (mine === round.current) setState((now) => ({ key, value: now.key === key ? now.value : null, problem: latest.current.describe(error) }))
    }
  }, [key])
  useEffect(() => {
    void load()
    return () => {
      // an answer after the page is left, or about something else, is nobody's
      round.current += 1
    }
  }, [load])
  /** A value that an answer brought: a read that started before it is older. */
  const keep = useCallback(
    (value: T) => {
      round.current += 1
      setState({ key, value, problem: null })
    },
    [key],
  )
  const now = state.key === key ? state : { value: null, problem: null }
  return { value: now.value, problem: now.problem, load, keep }
}

export function useWhileAtWork(isAtWork: boolean, again: () => void): void {
  useEffect(() => {
    if (!isAtWork) return
    const timer = setInterval(again, AT_WORK_MS)
    return () => clearInterval(timer)
  }, [isAtWork, again])
}
