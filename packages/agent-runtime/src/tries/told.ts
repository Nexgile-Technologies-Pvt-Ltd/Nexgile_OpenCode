/**
 * What the model of a chat was given for its last call, for the person who tries the draft (CHT-6). It goes with the case, encrypted with its key,
 * because messages stand in it. A file in the object store and no row: the next call writes over it, and only whoever watches the try reads it.
 */
import { type TryToldInput, TryToldInput as Told } from '@nexgile/agent-spec/studio-link'
import type { Json, ModelRequest, RunScope } from '../contracts/index.ts'
import { CannotDecrypt, decrypt, encrypt } from '../record/case-keys.ts'
import type { ObjectStore } from '../store/index.ts'

type Place = Pick<RunScope, 'areaId' | 'runId'>
/** With the values of the run, so that it goes when they do. */
const objectOf = ({ areaId, runId }: Place): string => `${areaId}/runs/${runId}/told`
const placeOf = ({ areaId, runId }: Place): string => `try-told ${JSON.stringify([areaId, runId])}`

/** What a tool got for a file that opens only with it. Somebody who tries a draft has no need of it. */
const withoutPassword = (input: Json): Json => (typeof input === 'object' && input !== null && !Array.isArray(input) && typeof input.password === 'string' ? { ...input, password: '•••' } : input)

/** The words of a request, as a person reads them. Pictures are too large, so only their number stands there. */
export const toldFrom = ({ request: { role, instructions, messages, tools }, call }: { request: ModelRequest; call: number }): TryToldInput => ({
  role, call, instructions,
  messages: messages.map((message) => {
    if (message.role === 'tool') return { by: 'tool', text: message.text, tools: [{ name: message.name, input: null }] }
    if (message.role === 'user') return { by: 'person', text: message.text, ...(message.pictures?.length && { pictures: message.pictures.length }) }
    return { by: 'agent', text: message.text, ...(message.toolCalls.length > 0 && { tools: message.toolCalls.map(({ name, input }) => ({ name, input: withoutPassword(input) })) }) }
  }),
  tools: tools.map(({ name, description, input }) => ({ name, description, input })),
})

export const keepTold = (objects: ObjectStore, place: Place, caseKey: Uint8Array, told: TryToldInput): Promise<void> =>
  objects.put(objectOf(place), encrypt(caseKey, placeOf(place), new TextEncoder().encode(JSON.stringify(told))))

/** Null: no model was asked yet, or nobody can read it any more. */
export async function readTold(objects: ObjectStore, place: Place, caseKey: Uint8Array): Promise<TryToldInput | null> {
  const bytes = await objects.get(objectOf(place))
  if (bytes === null) return null
  try {
    return Told.parse(JSON.parse(new TextDecoder().decode(decrypt(caseKey, placeOf(place), bytes))))
  } catch (error) {
    if (error instanceof CannotDecrypt) return null
    throw error
  }
}
