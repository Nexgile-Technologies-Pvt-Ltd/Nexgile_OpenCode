/** What a map says of the long run that drew it (DGN-1): that a run made it, how many parts it has now, and what may be missing. Pure. */
import type { DesignMap, DesignMapRun } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'

export interface RunLine {
  key: string
  values?: Record<string, unknown>
}

/** The parts on the map as it is now, also those that people added since. A person is no part of the system. */
export const partsOnMap = (system: Pick<DesignMap, 'boxes'>): number => system.boxes.filter((b) => b.level === 'part' && b.kind !== 'person').length

/** "made by the run that wrote the requirements, 10 parts"; null for a map that people made. */
export const madeByRun = (system: Pick<DesignMap, 'boxes' | 'run'>): (RunLine & { runId: string }) | null =>
  system.run?.madeMap ? { runId: system.run.id, key: 'specs.designMap.run.made', values: { count: partsOnMap(system) } } : null

/** Why something may be missing, each reason in a sentence; none when the run read everything. */
export function missingLines({ notRead, hidden, broken, left }: Pick<DesignMapRun, 'notRead' | 'hidden' | 'broken' | 'left'>): RunLine[] {
  const lines: Array<RunLine | false> = [
    notRead.length > 0 && { key: 'specs.designMap.run.notRead', values: { names: formatList(notRead.map((r) => r.fullName)) } },
    hidden > 0 && { key: 'specs.designMap.run.hidden', values: { count: hidden } },
    broken.length > 0 && { key: 'specs.designMap.run.broken', values: { count: broken.length, names: formatList(broken.map((b) => b.path)) } },
    left > 0 && { key: 'specs.designMap.run.left', values: { count: left, number: formatNumber(left) } },
  ]
  return lines.filter((line) => line !== false)
}
