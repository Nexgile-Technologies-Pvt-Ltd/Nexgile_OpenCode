/** The values that a page shows results with (FLW-3): those of the last try of the workflow, read once when the page opens. */
import { useCallback, useMemo } from 'react'
import type { ExprValues } from '@nexgile/agent-spec/expr'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { StudioRuntime } from '@nexgile/platform-client'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { lastValues, valuesOf, type LastValues } from './last-values'
import type { KeptExamples } from './use-examples'

/** Where the tries of the project are. */
export interface TriesOf {
  client: StudioClient
  orgId: string
  projectId: string
  /** Whether a Runtime belongs to another unit than the project, so that nothing of it runs there. */
  isApart?(runtime: StudioRuntime): boolean
  /** The address of the page "Try it", or of one try there. */
  hrefOf(tryId: string | null): string
  /** The files that a person chose as examples, for as long as the page is there. */
  examples: KeptExamples
}

export interface ValuesHere {
  /** `none`: nobody has tried this workflow yet, or it was deleted. */
  state: 'reading' | 'none' | 'failed' | 'there'
  now: ExprValues | null
  last: LastValues | null
  /** That of the workflow, in which days are written when nothing else is said. */
  timeZone: string
  error: unknown
  again(): void
}

export function useValues({ client, orgId, projectId }: TriesOf, workflow: string, model: PackageModel, timeZone: unknown): ValuesHere {
  // The package may change while the page is open, and the values of the try do not
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const read = useCallback((signal: AbortSignal) => lastValues(client, { orgId, projectId }, workflow, model, signal), [client, orgId, projectId, workflow])
  const { value: last, error, reading, again } = useRead(read)
  const zone = typeof timeZone === 'string' && timeZone !== '' ? timeZone : 'UTC'
  const now = useMemo(() => last && valuesOf(last, zone), [last, zone])
  return { state: reading ? 'reading' : error !== null ? 'failed' : last ? 'there' : 'none', now, last, timeZone: zone, error, again }
}
