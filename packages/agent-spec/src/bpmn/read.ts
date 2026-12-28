/**
 * The procedures of a BPMN file (2.0) as drafts of our own. The order of the steps, who does them and what they are called come in. What a step
 * needs here and the file cannot say, such as the agent, the action or the condition, stays empty, so the check asks for it. Whatever the file
 * says in words that are not ours goes into a note at the step, and nothing is guessed or lost in silence.
 *
 * BPMN draws lines that go anywhere. A procedure here is a list with branches inside. So a split is closed where all its ways meet again, and
 * a line that jumps into another branch, or back, becomes a note that says where it went.
 */
import { decodeXml } from '../xml/letters.ts'
import { readXml } from '../xml/read.ts'
import { idFrom } from '../edit/index.ts'
import { bytesOfDraft, unreadableBecause } from '../files/one-file.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { filePath } from '../schema/package.ts'
import type { Json } from '../schema/values.ts'
import { attribute, drawingOf, oneLine, remarksOf, within } from './drawing.ts'
import { draftOf } from './draft.ts'

/** Something that a person has to know. `step`: the step that it stands at, or null for the whole procedure. */
export type BpmnNote = { step: string | null } & (
  /** Words that somebody wrote beside the drawing. */
  | { about: 'remark'; text: string }
  /** The branch is taken under this condition of the file. */
  | { about: 'when'; branch: string; text: string }
  /** The file does not say who or what does this step. It is a question to a person until somebody says more. */
  | { about: 'anybody' }
  /** Again, until this condition of the file holds. */
  | { about: 'until'; text: string }
  /** The way goes back to this step. */
  | { about: 'back'; text: string }
  /** The way goes on with this step, which stands in another branch. */
  | { about: 'goes_on'; text: string }
  /** The first message, time or signal decides which branch is taken. */
  | { about: 'first_event' }
  /** Several branches can be taken, each under its own condition. */
  | { about: 'some_branches' }
  /** An event on the edge of the step, by its kind. */
  | { about: 'edge'; text: string }
  /** The time as the file says it. */
  | { about: 'time'; text: string }
  /** The program or script behind it. */
  | { about: 'code'; text: string }
  /** The step is done several times: the words that say for what. */
  | { about: 'many'; text: string }
  /** This step and the next ones stand in a procedure of their own there. */
  | { about: 'inside'; text: string }
  /** From here on it has a beginning of its own there, beside the steps before. */
  | { about: 'own_start'; text: string }
  /** Steps of the file that no way of the draft leads to. */
  | { about: 'not_reached'; text: string }
  /** Who does it, in words that make no name of a role. */
  | { about: 'who'; text: string }
)

export interface BpmnFlow {
  /** An id for the workflow, out of its name. */
  id: string
  title: string
  /** What the file `workflows/<id>.yaml` says: a draft. */
  value: Record<string, Json>
  steps: number
  notes: BpmnNote[]
}
/** `too_deep`: more branches in branches than a file of ours can have. */
export type BpmnLeftWhy = 'no_steps' | 'too_many_steps' | 'too_deep'
export interface BpmnLeft { title: string; why: BpmnLeftWhy; steps: number }
export type BpmnRead =
  /** `passed`: kinds of things in the file that say nothing about the work, such as data and stores. */
  | { ok: true; flows: BpmnFlow[]; left: BpmnLeft[]; passed: string[] }
  | { ok: false; why: 'too_large' | 'letters' | 'doctype' | 'not_xml' | 'no_bpmn' | 'no_process'; line?: number }

/** Steps, gateways and events of one drawing. A workflow has 200 steps. */
const MOST_NODES = 1_000
export const MOST_BPMN_BYTES = 10 * 1024 * 1024
const SPACE = /^https?:\/\/www\.omg\.org\/spec\/BPMN\//i

export interface BpmnOptions {
  /** Ids of workflows that are there already. */
  taken?: ReadonlySet<string>
  timeZone?: string
}

export function readBpmn(file: Uint8Array | string, { taken = new Set(), timeZone = 'UTC' }: BpmnOptions = {}): BpmnRead {
  if ((typeof file === 'string' ? file.length : file.byteLength) > MOST_BPMN_BYTES) return { ok: false, why: 'too_large' }
  const text = typeof file === 'string' ? file : decodeXml(file)
  if (text === null) return { ok: false, why: 'letters' }
  const xml = readXml(text)
  if (!xml.ok) return xml
  const { root } = xml
  if (root.name !== 'definitions' || !SPACE.test(root.space)) return { ok: false, why: 'no_bpmn' }
  const processes = within(root, 'process')
  if (processes.length === 0) return { ok: false, why: 'no_process' }

  // The name of a pool is the one that people see
  const pools = new Map(within(root, 'collaboration').flatMap((one) => within(one, 'participant')).map((one) => [attribute(one, 'processRef'), oneLine(attribute(one, 'name'))]))
  const drawings = processes.map((process) => drawingOf(process, pools.get(attribute(process, 'id')) ?? ''))
  const ids = new Set(taken)
  const names = new Map<string, string>()
  for (const drawing of drawings) {
    const id = idFrom(drawing.title, 'procedure', ids)
    ids.add(id)
    names.set(drawing.id, id)
  }
  const outside = within(root, 'collaboration')
  const [flows, left]: [BpmnFlow[], BpmnLeft[]] = [[], []]
  for (const drawing of drawings) {
    drawing.remarks.push(...remarksOf(outside, (id) => drawing.nodes.has(id)).filter(({ about }) => about !== null || drawings.length === 1))
    // No list of ours can hold it, and its ways are not looked at
    if (drawing.nodes.size > MOST_NODES) {
      left.push({ title: drawing.title, why: 'too_many_steps', steps: drawing.nodes.size })
      continue
    }
    const made = draftOf(drawing, { id: names.get(drawing.id)!, timeZone, root, workflows: names })
    const why = made.steps === 0 ? 'no_steps' : made.steps > PACKAGE_LIMITS.steps ? 'too_many_steps' : isReadable(made) ? null : 'too_deep'
    if (why === null) flows.push(made)
    else left.push({ title: made.title, why, steps: made.steps })
  }
  return { ok: true, flows, left, passed: [...new Set(drawings.flatMap(({ passed }) => [...passed]))].sort() }
}

function isReadable({ id, value }: BpmnFlow): boolean {
  const path = filePath('workflows', id)
  return unreadableBecause(path, bytesOfDraft(path, { id, ...value })).length === 0
}
