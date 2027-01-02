/**
 * A knowledge base as a file (docs/agents/knowledge-bases.md, "A base as a file"): what somebody would take along, and the file itself. It is taken in again with the routes that are there for
 * every document, so nothing in such a file passes a check by it.
 */
import { MOST_QUESTIONS } from '@nexgile/agent-runtime/knowledge-bases'
import { z } from 'zod'
import { downloadAhead } from '../http/downloads.ts'
import { route } from '../http/routes.ts'
import { savedAs } from '../inbox/given-file.ts'
import { questionTable } from '../knowledge/question-table.ts'
import { asked, at, BasePath, DocumentName, feature, ONE, who } from './knowledge-bases.ts'

const WHOLE = `${ONE}/whole`

export const wholeBaseRoutes = [
  route({
    id: 'knowledge_bases.whole',
    method: 'GET',
    path: WHOLE,
    who,
    feature,
    summary: 'What goes along when somebody saves this knowledge base as a file: the documents of the version that answers which people and programs have brought, and which the caller may read. For whoever reads in the base and changes its documents.',
    params: BasePath,
    answer: z.object({
      /** 0: none answers yet. */
      version: z.int(),
      documents: z.int(),
      bytes: z.number(),
      /** The caller may not read them. They stay out. */
      hidden: z.int(),
      /** A source brings them, and brings them again wherever it is set up. They stay out. */
      fromSources: z.int(),
      /** A workflow has kept them out of a case, with which they are deleted. They stay out. */
      fromCases: z.int(),
      /** Their files are not here any more. They stay out. */
      lost: z.int(),
      /** One file for each: the base does not always fit into one. */
      parts: z.array(z.object({ after: z.string().nullable(), to: z.string().nullable(), documents: z.int(), bytes: z.number() })),
    }),
    async handle(ctx) {
      const { base: _, ...look } = await asked(ctx.runtime.wholeBases.look(...at(ctx)))
      return look
    },
  }),
  route({
    id: 'knowledge_bases.whole_file',
    method: 'GET',
    path: `${WHOLE}/file`,
    who,
    feature,
    summary: 'The knowledge base as a ZIP archive: the files of its documents as somebody gave them, its known questions as a table, and `knowledge-base.json` with everything that is said about each document, and with who may read it. That somebody has taken it stands in the record of the area.',
    params: BasePath,
    query: z.object({
      /** The one of `whole`, so that all files of a base say the same. Left out: the one that answers. */
      version: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
      /** Only the documents behind this name, in the order of `parts`. Left out: from the beginning. */
      after: DocumentName.optional(),
      /** Up to this name, and with it. Left out: to the end. */
      to: DocumentName.optional(),
    }),
    answer: { own: 'A ZIP archive', type: 'application/zip' },
    errors: ['conflict', 'too_many'],
    async handle(ctx) {
      const { version, after = null, to = null } = ctx.query
      const questions = async () => {
        const known = await ctx.runtime.questionsOfBases.list(...at(ctx), { state: 'known', limit: MOST_QUESTIONS })
        return { table: questionTable(known.questions, 'en'), count: known.questions.length }
      }
      const saved = await asked(ctx.runtime.wholeBases.save(...at(ctx), { version, after, to, questions }))
      return new Response(await downloadAhead(saved.bytes), { headers: { ...savedAs(`${ctx.params.base}-${saved.version}.zip`), 'content-type': 'application/zip' } })
    },
  }),
]
