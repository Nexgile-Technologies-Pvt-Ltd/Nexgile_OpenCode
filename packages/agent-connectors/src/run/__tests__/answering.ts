/** A system whose answers a test writes down: for what its made-up copy never says, and for what exactly it is asked. */
import type { Json, JsonObject } from '../../json.ts'
import type { FileThere, FunctionParts } from '../index.ts'
import { NO_FILES } from './no-files.ts'

/** A question with its values in their places. */
export interface Asked { method: string; path: string; query: JsonObject; headers: JsonObject; body: Json | undefined; values: JsonObject }
/** What comes for a path, or for its method and its path, or what is worked out from the question. */
export type Answers = Readonly<Record<string, Json | ((asked: Asked) => Json)>>

/** `${input.name}` stands for a value, whatever that is, and else it is a part of a text. */
function filled(place: Json | undefined, values: JsonObject, run: JsonObject): Json | undefined {
  if (typeof place === 'string') {
    const [, from, name] = /^\$\{(input|run)\.(\w+)\}$/.exec(place) ?? []
    if (name !== undefined) return (from === 'run' ? run : values)[name]
    return place.replace(/\$\{input\.(\w+)\}/g, (_, one: string) => String(values[one]))
  }
  if (Array.isArray(place)) return place.map((one) => filled(one, values, run)!)
  if (typeof place === 'object' && place !== null) return Object.fromEntries(Object.entries(place).map(([name, one]) => [name, filled(one, values, run)!]))
  return place
}
/** The answer is a file with this text in it. */
export const asFile = (text: string): FileThere => ({ name: null, type: 'application/json', bytes: new TextEncoder().encode(text) })

export type Answered = FunctionParts & { asked: Asked[]; notes: string[]; written: JsonObject[] }
export function answering(input: JsonObject, answers: Answers, { at, ...more }: { at: string } & Partial<FunctionParts>): Answered {
  const [asked, notes, written]: [Asked[], string[], JsonObject[]] = [[], [], []]
  return {
    asked, notes, written, input, own: [], run: {}, now: () => new Date(at), ...NO_FILES, note: (text) => void notes.push(text), writeDown: async (value) => void written.push(value), fields: async () => { throw new Error('This function asks for no fields.') },
    async ask({ method, path, query, headers, body }, values = {}, how = {}) {
      const all = values as JsonObject
      const run = (more.run ?? {}) as JsonObject
      const one: Asked = { method, path, query: (filled(query as Json, all, run) ?? {}) as JsonObject, headers: (filled(headers as Json, all, run) ?? {}) as JsonObject, body: filled(body as Json, all, run), values: all }
      asked.push(one)
      const given = answers[`${method} ${path}`] ?? answers[path]
      if (given === undefined) throw new Error(`Nobody answers ${method} ${path}.`)
      const value = typeof given === 'function' ? given(one) : given
      return { status: 200, value: how.asFile === undefined ? value : undefined, version: null, headerOf: () => null, file: how.asFile === undefined ? null : asFile(JSON.stringify(value)) }
    },
    ...more,
  }
}
