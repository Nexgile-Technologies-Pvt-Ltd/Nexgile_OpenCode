/**
 * A question over the facts is a path: from one thing whose name stands in the question, over approved links, to things of the kind that is asked for
 * (docs/agents/knowledge-facts.md, "Asking the facts"). A model writes it, and nothing of it runs before all of it was checked here. A path has no names
 * of tables, no conditions and no words that a database reads, so the worst that a model can write is another question. Pure.
 */
import { z } from 'zod'
import { type FactKind, type FactLink, type FactMap, kindOf, linkOf } from './map.ts'

export const PATH_LIMITS = {
  /** Links from the first thing to the last one. */
  links: 6,
  /** Things that one question can name. */
  things: 20,
  answers: 200,
  /** Milliseconds for all of it in the database. */
  ms: 2_000,
  /** Things that can lie on the way at once. Whoever asks about more has to say more exactly what they mean. */
  onTheWay: 100_000,
} as const

export interface PathStep {
  link: string
  /** From the side "to" of the link to its side "from". */
  isBack: boolean
}
/** A thing that the question can mean. */
export interface NamedThing {
  id: string
  kind: string
  /** As the documents write it. */
  name: string
}
export interface FactPath {
  start: NamedThing
  steps: PathStep[]
  /** The kind of what is found at the end. */
  answer: string
  /** Null: everything at the end is an answer. Otherwise only this one is, and the question is whether the path leads there. */
  end: NamedThing | null
}

const WrittenSchema = z.strictObject({
  start: z.int(),
  path: z.array(z.strictObject({ link: z.string(), back: z.boolean().default(false) })),
  answer: z.string(),
  end: z.int().nullable().default(null),
})

/** What is wrong with a path, for the model that has written it. No name of a thing stands in it. */
export class BadPath extends Error {
  override readonly name = 'BadPath'
  constructor(
    readonly code: 'shape' | 'thing' | 'link' | 'direction' | 'length' | 'end',
    message: string,
  ) {
    super(message)
  }
}

const listed = (ids: readonly string[]): string => (ids.length === 0 ? 'none' : ids.map((id) => `"${id}"`).join(', '))

/** The path that somebody has written, once every part of it is known and fits to the one before. Throws `BadPath`. */
export function checkPath({ kinds, links }: Pick<FactMap, 'kinds' | 'links'>, things: readonly NamedThing[], written: unknown): FactPath {
  const parsed = WrittenSchema.safeParse(written)
  if (!parsed.success) throw new BadPath('shape', `This is no path: ${parsed.error.issues.slice(0, 3).map(({ path, message }) => `${path.join('.') || 'all of it'}: ${message}`).join('; ')}`)
  const { start: first, path, answer, end: last } = parsed.data
  const thing = (number: number, field: string): NamedThing => {
    const one = things[number - 1]
    if (!one) throw new BadPath('thing', `"${field}" is ${number}, and there are ${things.length} things.`)
    return one
  }
  const start = thing(first, 'start')
  if (path.length === 0) throw new BadPath('length', 'The path has no link.')
  if (path.length > PATH_LIMITS.links) throw new BadPath('length', `The path has ${path.length} links, and at most ${PATH_LIMITS.links} are possible.`)
  let here = start.kind
  const steps = path.map(({ link: id, back }, index): PathStep => {
    const link = linkOf({ links }, id)
    if (!link) throw new BadPath('link', `Link ${index + 1} of the path is "${id}", and there is no such link. There are: ${listed(links.map((one) => one.id))}.`)
    const [begins, leads] = back ? [link.to, link.from] : [link.from, link.to]
    if (begins !== here) {
      const other = leads === here ? ` Write "back": ${String(!back)} to go it the other way round.` : ''
      throw new BadPath('direction', `Link ${index + 1} of the path, "${id}"${back ? ' with "back": true' : ''}, begins at "${begins}", and the path is at "${here}" there.${other}`)
    }
    here = leads
    return { link: id, isBack: back }
  })
  if (!kindOf({ kinds }, answer)) throw new BadPath('end', `"answer" is "${answer}", and there is no such kind of things.`)
  if (here !== answer) throw new BadPath('end', `The path ends at "${here}", and "answer" says "${answer}".`)
  const end = last === null ? null : thing(last, 'end')
  if (end && end.kind !== answer) throw new BadPath('end', `The path ends at "${answer}", and the thing of "end" is a "${end.kind}".`)
  if (end && end.id === start.id) throw new BadPath('end', '"start" and "end" are the same thing.')
  return { start, steps, answer, end }
}

/** The first thing between `{` and its `}` that is JSON, whatever a model has written around it. Undefined: there is none. */
export function jsonIn(written: string): unknown {
  for (let from = written.indexOf('{'), tries = 0; from !== -1 && tries < 20; from = written.indexOf('{', from + 1), tries++) {
    let depth = 0
    let isText = false
    for (let at = from; at < written.length; at++) {
      const sign = written[at]
      if (isText) {
        if (sign === '\\') at++
        else if (sign === '"') isText = false
      } else if (sign === '"') isText = true
      else if (sign === '{') depth++
      else if (sign === '}' && --depth === 0) {
        try {
          return JSON.parse(written.slice(from, at + 1)) as unknown
        } catch {
          break
        }
      }
    }
  }
  return undefined
}

/** One link of a path between two kinds, for people: "Part", "is built into", "Unit". */
export interface ReadStep {
  from: FactKind
  link: FactLink
  isBack: boolean
  to: FactKind
}
export function stepsOf(map: Pick<FactMap, 'kinds' | 'links'>, { start, steps }: Pick<FactPath, 'start' | 'steps'>): ReadStep[] {
  let here = start.kind
  return steps.map(({ link: id, isBack }) => {
    const link = linkOf(map, id)!
    const from = kindOf(map, here)!
    here = isBack ? link.from : link.to
    return { from, link, isBack, to: kindOf(map, here)! }
  })
}
