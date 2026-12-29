/** A file that a person takes in, from the choice to what it would do to the project (FLW-8). Nothing leaves the browser on the way. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MOST_FILE_BYTES, type NotTaken, type TakenPackage } from '@nexgile/agent-spec/as-file'
import type { BpmnRead } from '@nexgile/agent-spec/bpmn'
import type { DmnRead } from '@nexgile/agent-spec/dmn'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { today } from '../edit/new-things'
import { useGap } from '../gaps'
import type { Judged } from './reading'
import { startReading, type Reader } from './start-reading'
import { withFlows } from './taking'

type Flows = Extract<BpmnRead, { ok: true }>
export type Found =
  | { is: 'nothing' }
  | { is: 'being_read'; name: string }
  /** `unreadable`: the browser gave no bytes, as for a folder. `stopped`: the program that reads it ended. */
  | { is: 'failed'; name: string; why: 'unreadable' | 'stopped'; again(): void }
  | { is: 'refused'; name: string; refused: NotTaken | (Extract<BpmnRead, { ok: false }> & { kind: 'bpmn' }) }
  | { is: 'package'; name: string; taken: TakenPackage }
  | { is: 'flows'; name: string; drawing: Flows }
  | { is: 'tables'; name: string; found: DmnRead }

const NONE: PackageFiles = new Map()

export interface TakingIn {
  found: Found
  choose(file: File): void
  /** The whole project as it would be. Null: there is none, or only tables came. */
  after: PackageFiles | null
  /** Null while it is looked at. */
  judged: Judged | null
  /** The program that looks at it ended. */
  isStopped: boolean
  again(): void
}

/** `before`: the files of the project, or null for a new one. */
export function useTakeIn(before: PackageFiles | null, start: () => Reader = startReading): TakingIn {
  const { t } = useTranslation()
  const oneRow = !useGap('flw', useCurrentOrg().orgId)
  const reader = useRef<Reader | null>(null)
  const [found, setFound] = useState<Found>({ is: 'nothing' })
  const [answer, setAnswer] = useState<{ of: PackageFiles; before: PackageFiles; judged: Judged | null } | null>(null)
  const [turn, setTurn] = useState(0)
  /** The last file that was chosen: what is read of an earlier one comes too late. */
  const last = useRef<File | null>(null)
  const was = before ?? NONE

  useEffect(() => () => {
    reader.current?.close()
    reader.current = null
  }, [])

  const choose = useCallback(async (file: File) => {
    last.current = file
    const { name } = file
    const isLast = () => last.current === file
    // Said before anything of it is read
    if (file.size > MOST_FILE_BYTES) return setFound({ is: 'refused', name, refused: { ok: false, why: 'too_large' } })
    setFound({ is: 'being_read', name })
    const again = () => void choose(file)
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      if (isLast()) setFound({ is: 'failed', name, why: 'unreadable', again })
      return
    }
    try {
      reader.current ??= start()
      const opened = await reader.current.open(was, { name, bytes, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, oneRow })
      if (!opened || !isLast()) return
      if (!opened.ok) setFound({ is: 'refused', name, refused: opened })
      else if (opened.kind === 'package') setFound({ is: 'package', name, taken: opened })
      else if (opened.kind === 'dmn') setFound({ is: 'tables', name, found: opened.found })
      else if (!opened.found.ok) setFound({ is: 'refused', name, refused: { ...opened.found, kind: 'bpmn' } })
      else setFound({ is: 'flows', name, drawing: opened.found })
    } catch {
      if (isLast()) setFound({ is: 'failed', name, why: 'stopped', again })
    }
  }, [was, start, oneRow])

  const after = useMemo(() => {
    if (found.is === 'package') return found.taken.files
    if (found.is !== 'flows' || found.drawing.flows.length === 0) return null
    const { name, drawing: { flows } } = found
    return withFlows(t, was, { name, flows, title: flows[0]!.title, day: today() })
  }, [found, was, t])

  useEffect(() => {
    if (!after) return
    let isOld = false
    reader.current?.judge(was, after).then(
      (judged) => { if (judged && !isOld) setAnswer({ of: after, before: was, judged }) },
      () => { if (!isOld) setAnswer({ of: after, before: was, judged: null }) },
    )
    return () => { isOld = true }
  }, [after, was, turn])

  const own = answer?.of === after && answer.before === was ? answer : null
  return {
    found, after, judged: own?.judged ?? null, isStopped: own !== null && own.judged === null,
    choose: useCallback((file) => void choose(file), [choose]),
    again: useCallback(() => {
      setAnswer(null)
      setTurn((now) => now + 1)
    }, []),
  }
}
