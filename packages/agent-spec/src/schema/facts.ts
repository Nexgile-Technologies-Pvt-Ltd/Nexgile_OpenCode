/**
 * `facts/<id>.yaml`: what one document says about the things of the company and how they belong together: "Alder GmbH — supplies — valve V-7".
 * The kinds and the relations are the objects and the links of the business map, so there is no second vocabulary. Each fact has the words
 * of the document that say it, and holds only after a person has approved it. (docs/agents/knowledge.md, "Facts out of documents")
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { DescriptionSchema, IdSchema, text, TitleSchema } from './text.ts'
import { didYouMean } from './unknown-field.ts'

export const ThingSchema = z
  .strictObject({
    kind: IdSchema.describe('What it is: an object of the business map, such as "supplier".'),
    name: TitleSchema.describe('How the document calls it.'),
    also: z.array(TitleSchema).max(PACKAGE_LIMITS.otherNames).describe('Other names of the same thing in this document.').optional(),
    about: DescriptionSchema.describe('What tells it from another thing with the same name: "the branch in Hamburg".').optional(),
  })
  .meta({ id: 'Thing' })
export type Thing = z.infer<typeof ThingSchema>

export const FACT_STATES = ['draft', 'approved'] as const
export const FactSchema = z
  .strictObject({
    id: IdSchema.describe('A short name that no other fact of this file has.'),
    from: IdSchema.describe('A thing of this file, on the side "from" of the link.'),
    link: IdSchema.describe('How they belong together: a link of the business map.'),
    to: IdSchema.describe('A thing of this file, on the side "to" of the link.'),
    words: text({ max: PACKAGE_LIMITS.reason }).describe('The words of the document that say it, exactly as they stand there. When they are no longer in the document, nobody hears of the fact.'),
    state: z.enum(FACT_STATES).describe('"approved": a person has compared it with the document. Agents only hear of these.'),
  })
  .meta({ id: 'Fact' })
export type Fact = z.infer<typeof FactSchema>

export const FactsSchema = z
  .strictObject({
    id: IdSchema.describe('The document that says all of this: the same as the name of the file, and of the file in documents/.'),
    things: z.record(IdSchema, ThingSchema).describe('The things by a name of your choice. The same name in the file of another document is the same thing.'),
    facts: z.array(FactSchema).max(PACKAGE_LIMITS.factsOfDocument).describe('What the document says about them.'),
  })
  .superRefine((value, ctx) => {
    const count = Object.keys(value.things).length
    if (count > PACKAGE_LIMITS.factsOfDocument) ctx.addIssue({ code: 'custom', message: `At most ${PACKAGE_LIMITS.factsOfDocument} things are possible. There are ${count}.`, path: ['things'] })
    const ids = new Set<string>()
    const said = new Map<string, string>()
    value.facts.forEach(({ id, from, link, to }, index) => {
      if (ids.has(id)) ctx.addIssue({ code: 'custom', message: `Two facts are called "${id}".`, path: ['facts', index, 'id'] })
      ids.add(id)
      for (const side of ['from', 'to'] as const) {
        const thing = { from, to }[side]
        if (!Object.hasOwn(value.things, thing)) ctx.addIssue({ code: 'custom', message: `There is no "${thing}" in "things" of this file.${didYouMean(thing, Object.keys(value.things))}`, path: ['facts', index, side] })
      }
      if (from === to) ctx.addIssue({ code: 'custom', message: 'A fact joins two things. Here it is the same one on both sides.', path: ['facts', index, 'to'] })
      const same = said.get(JSON.stringify([from, link, to]))
      if (same !== undefined) ctx.addIssue({ code: 'custom', message: `This says the same as the fact "${same}".`, path: ['facts', index] })
      else said.set(JSON.stringify([from, link, to]), id)
    })
  })
  .meta({ id: 'Facts', title: 'Facts of a document' })
export type DocumentFacts = z.infer<typeof FactsSchema>
