/**
 * The kinds of things and links of a knowledge base that its owner has approved (docs/agents/knowledge-facts.md, "Kinds of things and links"). Nothing
 * else is read out of a document, and no question goes over another link. Pure.
 */
import { z } from 'zod'

export const MAP_LIMITS = { kinds: 40, links: 80, title: 80, about: 300, trusted: 100 } as const
/** What people and programs bring themselves, in place of the id of a source. */
export const BY_HAND = 'hand'

/** The id of a kind or a link. */
export const FactId = z.string().regex(/^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/, 'Use small letters, numbers, "_" and "-", and begin with a letter.').max(63)
const Title = z.string().trim().min(1).max(MAP_LIMITS.title)

export const KindSchema = z.strictObject({
  id: FactId,
  /** "Part". */
  title: Title,
  /** For the model that reads the documents: what is one, and what is not. */
  about: z.string().trim().max(MAP_LIMITS.about).default(''),
})
export type FactKind = z.infer<typeof KindSchema>

export const LinkKindSchema = z.strictObject({
  id: FactId,
  /** Between the two names: "is built into". */
  title: Title,
  /** The other way round: "contains". Empty: there are no words for it. */
  back: z.string().trim().max(MAP_LIMITS.title).default(''),
  from: FactId,
  to: FactId,
  /** On this side there can be only one for each thing on the other: an order has one customer. Then two facts that name two of them cannot both be true. */
  one: z.enum(['from', 'to', 'both']).nullable().default(null),
  about: z.string().trim().max(MAP_LIMITS.about).default(''),
})
export type FactLink = z.infer<typeof LinkKindSchema>

export const FactMapSchema = z
  .strictObject({
    kinds: z.array(KindSchema).max(MAP_LIMITS.kinds),
    links: z.array(LinkKindSchema).max(MAP_LIMITS.links),
    /** The sources of the base whose facts nobody has to look at. */
    trusted: z.array(z.union([z.literal(BY_HAND), z.uuid()])).max(MAP_LIMITS.trusted).default([]),
  })
  .superRefine(({ kinds, links }, ctx) => {
    const say = (path: PropertyKey[], message: string): void => ctx.addIssue({ code: 'custom', path, message })
    const twice = (what: 'kinds' | 'links', all: ReadonlyArray<{ id: string }>): void =>
      all.forEach(({ id }, index) => all.findIndex((one) => one.id === id) < index && say([what, index, 'id'], `"${id}" stands here twice.`))
    twice('kinds', kinds)
    twice('links', links)
    const titles = kinds.map(({ title }) => title.toLowerCase())
    titles.forEach((title, index) => titles.indexOf(title) < index && say(['kinds', index, 'title'], `Two kinds are called "${kinds[index]!.title}".`))
    const known = new Set(kinds.map(({ id }) => id))
    links.forEach((link, index) => {
      for (const side of ['from', 'to'] as const) if (!known.has(link[side])) say(['links', index, side], `There is no kind "${link[side]}".`)
    })
  })
export type FactMap = z.infer<typeof FactMapSchema>

/** As it was kept. What a newer version of the Runtime has written beside it, this one does not know. */
export const KeptMapSchema = z.object({ kinds: z.array(KindSchema.strip()), links: z.array(LinkKindSchema.strip()), trusted: z.array(z.string()) })

export const NO_MAP: FactMap = { kinds: [], links: [], trusted: [] }
export const kindOf = ({ kinds }: Pick<FactMap, 'kinds'>, id: string): FactKind | null => kinds.find((kind) => kind.id === id) ?? null
export const linkOf = ({ links }: Pick<FactMap, 'links'>, id: string): FactLink | null => links.find((link) => link.id === id) ?? null
/** The sides of a link on which one thing has only one on the other side. */
export const singleSides = ({ one }: Pick<FactLink, 'one'>): Array<'from' | 'to'> => (one === 'to' ? ['from'] : one === 'from' ? ['to'] : one === 'both' ? ['from', 'to'] : [])
/** What stands between two things, read from this side. */
export const wordsOf = ({ title, back }: Pick<FactLink, 'title' | 'back'>, isBack: boolean): string => (!isBack ? title : back === '' ? `← ${title}` : back)
