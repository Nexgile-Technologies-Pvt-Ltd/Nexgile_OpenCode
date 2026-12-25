/**
 * The test set of Studio's assistant (STU-3): 30 made-up descriptions as people write them, ten short, ten long, and ten in which something
 * is missing or contradicts itself. They stand in `descriptions/*.yaml`. Every company, system and number in them is made up.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'

export const KINDS = ['short', 'long', 'gaps'] as const
export type Kind = (typeof KINDS)[number]

const Words = z.array(z.string().min(1)).min(1)
const Description = z.strictObject({
  id: z.string().regex(/^[a-z][a-z-]*$/),
  language: z.enum(['en', 'de']),
  /** The title of the project. */
  title: z.string().min(1),
  /** The first message of the person. */
  text: z.string().min(1).transform((text) => text.trim()),
  /** What the person answers when the assistant asks: the rest of what they know. */
  knows: z.string().min(1).transform((text) => text.trim()),
  /** Numbers that a package for this work has to say somewhere, in digits only. One digit stands in every package, so it would say nothing. */
  holds: z.array(z.string().regex(/^\d{2,}$/)).default([]),
  gap: z
    .strictObject({
      /** What is open. */
      what: z.string().min(1),
      /** A question asks about it when it has a word of each group. The beginning of a word is enough. */
      asked: z.array(Words).min(1),
      /** Questions that ask about it. */
      such_as: Words,
    })
    .optional(),
})
export type Description = z.output<typeof Description> & { kind: Kind }

export const DESCRIPTIONS: readonly Description[] = KINDS.flatMap((kind) =>
  z.array(Description).parse(parse(readFileSync(join(import.meta.dir, 'descriptions', `${kind}.yaml`), 'utf8'))).map((one) => ({ ...one, kind })),
)

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The word, or a longer one that begins with it. A number is only itself. */
const has = (text: string, word: string): boolean => new RegExp(`(?<![\\p{L}\\d])${escaped(word)}${/\d$/.test(word) ? '(?![\\d]|[.,]\\d)' : ''}`, 'iu').test(text)

/** Does this question ask about the gap? The words are a help for the count. The report prints the questions, so that a person can judge. */
export const asksAbout = (gap: NonNullable<Description['gap']>, question: string): boolean => gap.asked.every((group) => group.some((word) => has(question, word)))

/** The number stands in the text by itself: 3000, 3,000, 3.000 or 3000.00, and not as a part of 13000. */
export const saysNumber = (text: string, digits: string): boolean =>
  new RegExp(`(?<![\\d]|\\d[.,])${digits.replace(/\B(?=(\d{3})+$)/g, '[.,]?')}(?!\\d|[.,]\\d{3})`).test(text)
