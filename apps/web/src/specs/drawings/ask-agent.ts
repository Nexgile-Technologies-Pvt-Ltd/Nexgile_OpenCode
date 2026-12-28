/**
 * What the agent is asked for at a drawing (KNW-5): each way opens the drawer on a new chat with the request filled in and the built-in
 * skill chosen. The person reads it, adds what they want, and sends it; nothing is sent before.
 *
 * A request names the drawing by its number, never with words out of its page: those could be somebody else's, and in the box they would
 * stand as the person's own.
 */
import { DRAWINGS_LIMITS, type DrawingDetail } from '@nexgile/platform-client'
import { flagsStore, useFlag } from '../../shell/flags'
import { documentLabel, referenceKey, type DraftReference } from '../agent/chat/references'
import { openChatWithSkill, requestTitle, type DraftOutcome } from '../tests/draft-with-agent'
import { DRAWINGS_FLAG, type T } from './model'

/** The built-in skill (`CLICKABLE_DESIGN_SOURCE` of `@nexgile/spec-model/skills`, whose catalogue stays out of the web app). */
export const CLICKABLE_DESIGN_SOURCE = 'builtin/clickable-design'

const FLAGS = ['specs.agent_chat', 'specs.agent_writes', DRAWINGS_FLAG] as const
/** The agent can make drawings in the organisation (off only when the platform said so). */
export const drawingAgentOn = (orgId: string): boolean => FLAGS.every((flag) => flagsStore.isOn(orgId, flag))
export function useDrawingAgent(orgId: string): boolean {
  const chat = useFlag(FLAGS[0], orgId)
  const writes = useFlag(FLAGS[1], orgId)
  const drawings = useFlag(FLAGS[2], orgId)
  return chat && writes && drawings
}

export type DrawingWay = 'change' | 'repair' | 'take' | 'add' | 'slides'
const WAY_KEYS: Readonly<Record<DrawingWay, string>> = {
  change: 'specs.drawings.ask.change',
  repair: 'specs.drawings.ask.repair',
  take: 'specs.drawings.ask.take',
  add: 'specs.drawings.ask.add',
  slides: 'specs.drawings.ask.slides',
}

/** `ids`: the criteria that are missing (`add`). */
export function drawingRequest(t: T, way: DrawingWay, drawing: Pick<DrawingDetail, 'id' | 'kind' | 'title' | 'document' | 'requirement'>, version: number, ids: readonly string[] = []): string {
  const which = t(drawing.kind === 'slides' ? 'specs.drawings.ask.slidesOf' : 'specs.drawings.ask.designOf', { title: requestTitle(drawing.title), id: drawing.id, version })
  const text = drawing.document === null ? '' : t(drawing.requirement === null ? 'specs.drawings.ask.text' : 'specs.drawings.ask.requirement', { document: requestTitle(drawing.document.title), requirement: drawing.requirement })
  return t(WAY_KEYS[way], { which, text, ids: ids.join(', '), count: ids.length, max: DRAWINGS_LIMITS.slides })
}

export interface DrawingAsk {
  orgId: string
  projectId: string
  request: string
  /** The document it is about, as a chip. */
  document?: { id: string; title: string; specTitle?: string | null } | null
  from?: Element | null
}

export function askForDrawing({ orgId, projectId, request, document, from }: DrawingAsk): Promise<DraftOutcome> {
  return openChatWithSkill({ orgId, projectId, request, source: CLICKABLE_DESIGN_SOURCE, reference: document ? chipOf(document) : null, ...(from === undefined ? {} : { from }) })
}

function chipOf({ id, title, specTitle = null }: { id: string; title: string; specTitle?: string | null }): DraftReference {
  const ref = { kind: 'document' as const, id }
  return { key: referenceKey(ref), ref, kind: 'document', label: documentLabel({ title, specTitle }) }
}
