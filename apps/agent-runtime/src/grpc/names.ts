/** How the names of the routes are written in a .proto file, and back. */

export class ShapeError extends Error {}

/** Words that a language keeps for itself, so that a program in it could not write the name of the field. In JSON they are called as in REST. */
const KEPT_WORDS: Readonly<Record<string, string>> = { for: 'for_what', from: 'from_where', as: 'as_whom', is: 'is_what', in: 'in_which' }

/** `caseKey` → `case_key`. The way back has to lead to the same name, or a client that writes JSON would write another one. */
export function snake(name: string): string {
  if (KEPT_WORDS[name] !== undefined) return KEPT_WORDS[name]
  const text = name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
  if (!/^[a-z][a-z0-9]*(_[a-z][a-z0-9]*)*$/.test(text) || camel(text) !== name) throw new ShapeError(`"${name}" cannot be the name of a field in a .proto file. Name the field of the route in another way, or give it a name in calls.ts.`)
  return text
}
export const camel = (name: string): string => name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
