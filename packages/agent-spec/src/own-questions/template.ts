/**
 * A sentence with places, `May the step "{step}" give a model {what}?`: it is written with values, and a reader finds the values in what was written.
 * `{+later}` is a sentence that stands there or not.
 */
type NameOf<P extends string> = P extends `+${infer N}` ? N : P
/** The places in a sentence, for the compiler: a forgotten value does not compile. */
export type PlacesOf<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? NameOf<P> | PlacesOf<Rest> : never

export type Values = Readonly<Record<string, string>>
/** What a place can hold, by its name. Without one: anything, and as little as possible. */
export type Shapes = Readonly<Record<string, RegExp>>
/** The sentences that can be missing, by the names of their places. */
export type Sentences = Readonly<Record<string, string>>

const PLACE = /\{(\+?)(\w+)\}/g

/** One pass: what looks like a place in a value stays as it is. */
export const fill = (template: string, values: Values, sentences: Sentences = {}): string =>
  template.replace(PLACE, (_, isSentence: string, name: string) => {
    if (isSentence) return values[name] ? sentences[name]! : ''
    if (values[name] === undefined) throw new Error(`The place ${name} has no value`)
    return values[name]
  })

type Part = { is: 'words'; text: string } | { is: 'sentence' | 'place'; name: string }
function partsOf(template: string): Part[] {
  const parts: Part[] = []
  let from = 0
  for (const { 0: place, 1: isSentence, 2: name = '', index } of template.matchAll(PLACE)) {
    if (index > from) parts.push({ is: 'words', text: template.slice(from, index) })
    parts.push({ is: isSentence ? 'sentence' : 'place', name })
    from = index + place.length
  }
  return from < template.length ? [...parts, { is: 'words', text: template.slice(from) }] : parts
}

/**
 * Reads what `fill` has written. Null: something else stands there. A value ends where the next words begin; only the last one is looked for until
 * the end fits. So a text of any length is read in one go, whatever somebody has written into it: one expression over all of it would try every way.
 */
export function reader(template: string, shapes: Shapes = {}, sentences: Sentences = {}): (text: string) => Record<string, string> | null {
  const parts = partsOf(template)
  const free = parts.flatMap((part, i) => (part.is === 'place' && !shapes[part.name] && parts.findIndex((one) => one.is === 'place' && one.name === part.name) === i ? [i] : []))
  const exact = Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, new RegExp(shape.source, 'uy')]))

  function read(text: string, from: number, at: number, known: Readonly<Record<string, string>>): Record<string, string> | null {
    const values = { ...known }
    for (let i = from; i < parts.length; i++) {
      const part = parts[i]!
      if (part.is === 'words' || (part.is === 'place' && values[part.name] !== undefined)) {
        const words = part.is === 'words' ? part.text : values[part.name]!
        if (!text.startsWith(words, at)) return null
        at += words.length
      } else if (part.is === 'sentence') {
        values[part.name] = text.startsWith(sentences[part.name]!, at) ? sentences[part.name]! : ''
        at += values[part.name]!.length
      } else if (exact[part.name]) {
        const shape = exact[part.name]!
        shape.lastIndex = at
        const found = shape.exec(text)
        if (!found) return null
        values[part.name] = found[0]
        at += found[0].length
      } else {
        const next = parts[i + 1]
        if (next === undefined) return { ...values, [part.name]: text.slice(at) }
        if (next.is !== 'words') throw new Error(`Nobody can tell where ${part.name} ends`)
        const isLast = i === free.at(-1)
        for (let end = text.indexOf(next.text, at); end >= 0; end = text.indexOf(next.text, end + 1)) {
          const all = { ...values, [part.name]: text.slice(at, end) }
          if (!isLast) return read(text, i + 1, end, all)
          const rest = read(text, i + 1, end, all)
          if (rest) return rest
        }
        return null
      }
    }
    return at === text.length ? values : null
  }
  return (text) => read(text, 0, 0, {})
}
