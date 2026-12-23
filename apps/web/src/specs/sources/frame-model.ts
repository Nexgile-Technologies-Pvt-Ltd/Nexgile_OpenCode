/**
 * DSI-5: what the app says of a frame in Figma that a requirement shows (docs/specs/figma-frames.md), without React: its
 * state in words, what differs between two versions of it, where its picture is, and when to look again.
 */
import type { FigmaFileState, FrameDifference, RequirementSource, RequirementSourceFrame } from '@nexgile/platform-client'

export interface FrameWords {
  key: string
  values?: Record<string, string | number>
}

/** The stored picture of one version, through the person's session (`specs.figma.picture`). */
export const pictureSrc = (orgId: string, projectId: string, frameId: string, version: number): string =>
  `/api/v1/orgs/${encodeURIComponent(orgId)}/spec-projects/${encodeURIComponent(projectId)}/figma/frames/${encodeURIComponent(frameId)}/versions/${version}/picture`

/** What the file's state means for what is shown; nothing while Figma answers. `waiting` has its own words, with a time. */
const FILE_KEYS: Readonly<Record<FigmaFileState, string | null>> = {
  followed: null,
  waiting: null,
  paused: 'specs.sources.frame.file.paused',
  failing: 'specs.sources.frame.file.failing',
  closed: 'specs.sources.frame.file.closed',
  disconnected: 'specs.sources.frame.file.disconnected',
}

/** The state of a frame in sentences, the most pressing one first. `date` and `when` write a day, and a time of day. */
export function frameStateWords(frame: RequirementSourceFrame, date: (iso: string) => string, when: (iso: string) => string): FrameWords[] {
  const { state, fileState, changedAt, waitUntil } = frame
  const waits = fileState === 'waiting' && waitUntil !== null
  const said: FrameWords[] = []
  if (state === 'waiting') said.push(waits ? { key: 'specs.sources.frame.waitsFirst', values: { when: when(waitUntil) } } : { key: fileState === 'followed' ? 'specs.sources.frame.soon' : 'specs.sources.frame.notRead' })
  if (state === 'changed') said.push({ key: 'specs.sources.frame.changed', values: { date: changedAt ? date(changedAt) : '' } })
  if (state === 'gone') said.push({ key: 'specs.sources.frame.gone', values: { date: changedAt ? date(changedAt) : '' } })
  if (waits && state !== 'waiting') said.push({ key: 'specs.sources.frame.waits', values: { when: when(waitUntil) } })
  const file = FILE_KEYS[fileState]
  if (file) said.push({ key: file })
  return said
}

/** One difference as a sentence. The names and the words in it are Figma's: they are shown as text. */
export function differenceWords({ what, part, before, after }: FrameDifference): FrameWords {
  const values = { part, before: before ?? '', after: after ?? '' }
  switch (what) {
    case 'text':
      return { key: 'specs.sources.frame.differs.text', values }
    case 'state':
      return { key: 'specs.sources.frame.differs.state', values }
    case 'component':
      return { key: before === null ? 'specs.sources.frame.differs.componentNew' : after === null ? 'specs.sources.frame.differs.componentGone' : 'specs.sources.frame.differs.component', values }
    case 'added':
      return { key: after && after !== part ? 'specs.sources.frame.differs.addedWords' : 'specs.sources.frame.differs.added', values }
    case 'removed':
      return { key: before && before !== part ? 'specs.sources.frame.differs.removedWords' : 'specs.sources.frame.differs.removed', values }
    case 'look':
      return { key: 'specs.sources.frame.differs.look', values }
    case 'size':
      return { key: 'specs.sources.frame.differs.size', values }
    case 'place':
      return { key: 'specs.sources.frame.differs.place', values }
  }
}

const SOON_MS = 10_000
const LONGEST_MS = 5 * 60_000

/** When a list with these sources is worth reading again: a frame or its picture is on its way. Null: nothing is awaited. */
export function readAgainIn(sources: readonly Pick<RequirementSource, 'frame'>[], now: number): number | null {
  const waits = sources.flatMap(({ frame }) => {
    if (!frame || (frame.state !== 'waiting' && frame.seen?.picture !== 'waiting' && frame.now?.picture !== 'waiting')) return []
    if (frame.fileState === 'waiting' && frame.waitUntil) return [Math.max(SOON_MS, Date.parse(frame.waitUntil) - now + SOON_MS)]
    return frame.fileState === 'followed' ? [SOON_MS] : []
  })
  return waits.length === 0 ? null : Math.min(LONGEST_MS, ...waits)
}
