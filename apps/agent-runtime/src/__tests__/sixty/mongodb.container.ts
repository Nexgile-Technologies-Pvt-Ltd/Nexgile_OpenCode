/** The sixty questions about documents (KNW-6): `bun run test:databases mongodb`. */
import { flatDocuments, grownDocuments, figureRows } from '@nexgile/agent-runtime/testing'
import { FigureDocumentsWorld, placedIn } from '../figures-documents-world.ts'
import { sixtyQuestions } from './sixty-tests.ts'

for (const [name, keep] of [['a collection for each table', flatDocuments], ['lines inside of their order, and several sorts of values in one field', grownDocuments]] as const) {
  sixtyQuestions(`sixty questions to MongoDB: ${name}`, () => FigureDocumentsWorld.open(keep, { orders: 1200 }), placedIn(keep(figureRows(5))))
}
