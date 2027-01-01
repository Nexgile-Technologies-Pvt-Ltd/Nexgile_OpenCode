/** The findings of the files as they stand in the editor (STU-6): the check runs beside the page whenever a file is different. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Finding } from '@nexgile/agent-spec/check'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { watchPresses, type Presses } from './after-press'
import type { CheckAnswer } from './checking'
import { startCheck } from './workers'

export interface Checked extends CheckAnswer {
  /** What was checked. While the person types, it is not yet what stands in the editor. */
  files: PackageFiles
  /** The check does not run. What is shown is from before. */
  isStopped: boolean
}

const answerOf = (findings: readonly Finding[]): CheckAnswer => {
  const errors = findings.filter(({ severity }) => severity === 'error').length
  return { findings, errors, warnings: findings.length - errors }
}

export interface Check {
  checked: Checked
  /** The findings of these files, as soon as they are there. Null when they cannot be had, or newer files came first. */
  findingsOf(files: PackageFiles): Promise<readonly Finding[] | null>
  /** After the check stopped. */
  again(): void
}

/** `first` is what the page found in the files that it opened with. */
export function useCheck(files: PackageFiles, first: readonly Finding[]): Check {
  const client = useRef<ReturnType<typeof startCheck> | null>(null)
  const [checked, setChecked] = useState<Checked>(() => ({ ...answerOf(first), files, isStopped: false }))
  const [turn, setTurn] = useState(0)
  const presses = useRef<Presses | null>(null)

  useEffect(() => {
    client.current = startCheck()
    presses.current = watchPresses(window)
    return () => {
      client.current?.close()
      client.current = null
      presses.current?.stop()
      presses.current = null
    }
  }, [])
  useEffect(() => {
    let isOld = false
    client.current!.run(files, undefined).then(
      // What is wrong stands above and between the fields, so it comes and goes when nobody presses anything. At once: a press could begin before React's own turn, and lose its button
      (answer) => { if (answer) presses.current?.after(() => { if (!isOld) flushSync(() => setChecked({ ...answer, files, isStopped: false })) }) },
      () => { if (!isOld) setChecked((last) => ({ ...last, isStopped: true })) },
    )
    return () => { isOld = true }
  }, [files, turn])

  const findingsOf = useCallback(async (wanted: PackageFiles) => (await client.current?.run(wanted, undefined).catch(() => null))?.findings ?? null, [])
  const again = useCallback(() => setTurn((last) => last + 1), [])
  return { checked, findingsOf, again }
}
