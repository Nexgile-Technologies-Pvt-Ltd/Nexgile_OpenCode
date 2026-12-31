/** 500 questions that are put together by chance, as pipelines of MongoDB (KNW-6): none of them holds a step that writes, runs a program or reads what the question does not name. */
import { expect, test } from 'bun:test'
import { Beside, type Part } from '@nexgile/agent-ontology/questions'
import { checkQuestion } from '@nexgile/agent-spec/asked'
import { flatDocuments, grownDocuments } from '../../testing/figure-documents.ts'
import { FIGURES_TODAY, figureRows } from '../../testing/figures.ts'
import { pipelinesOf } from './asked-documents.ts'
import { ASKABLE, madeUp } from './asked-world.ts'

/** Written down here once more, so that nobody makes the list of the program longer without a look at this one. */
const STEPS = ['$match', '$project', '$set', '$unwind', '$lookup', '$group', '$sort', '$limit']
const NEVER = /^\$(?:out|merge|unionWith|graphLookup|facet|function|accumulator|where|jsonSchema|rand|sampleRate|getField|setField|unsetField|meta|text|replaceRoot|replaceWith|documents|geoNear|search\w*|collStats|indexStats|currentOp|list\w+|planCacheStats|changeStream\w*|densify|fill|setWindowFields|bucket\w*|sample|redact|exec|eval)$/
const OF_THE_DATABASE = /^\$\$(?:ROOT|CURRENT|REMOVE|DESCEND|PRUNE|KEEP|NOW|CLUSTER_TIME|SEARCH_META|USER_ROLES)/

for (const [shape, keep] of [['a collection for each table', flatDocuments], ['lines inside of their order', grownDocuments]] as const) {
  test(`500 pipelines hold only steps of the list: ${shape}`, () => {
    const documents = keep(figureRows(30))
    const write = pipelinesOf(documents)
    const [collections, wrong] = [new Set(Object.keys(documents.documents)), [] as unknown[]]
    const asked = new Set<string>()
    const look = (part: Part, query: string): void => {
      if (part instanceof Beside || typeof part === 'number' || typeof part === 'boolean' || part === null) return
      if (typeof part === 'string') { if (OF_THE_DATABASE.test(part)) wrong.push({ query, part }); return }
      for (const [name, inside] of Object.entries(part)) {
        if (NEVER.test(name)) wrong.push({ query, name })
        look(inside, query)
      }
    }
    for (let seed = 1; asked.size < 500; seed++) {
      for (const query of madeUp(200, 7_919 * seed)) {
        const found = checkQuestion(query, ASKABLE, { today: FIGURES_TODAY, limit: 100 })
        if (!found.ok || asked.size === 500) continue
        asked.add(query)
        const { collection, stages, others } = write(found.question, ['finance-lead', 'sales-person'])
        for (const stage of stages) if (Object.keys(stage).length !== 1 || !STEPS.includes(Object.keys(stage)[0]!)) wrong.push({ query, stage: Object.keys(stage) })
        const read = [collection, ...stages.flatMap((stage) => ('$lookup' in stage ? [(stage.$lookup as { from: string }).from] : []))]
        if (!read.every((name) => collections.has(name)) || !read.slice(1).every((name) => others.includes(name))) wrong.push({ query, read })
        look(stages as Part, query)
      }
    }
    expect([asked.size, wrong.slice(0, 5)]).toEqual([500, []])
  }, 30_000)
}
