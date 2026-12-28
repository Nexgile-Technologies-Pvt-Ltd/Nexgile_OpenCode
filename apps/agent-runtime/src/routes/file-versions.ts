/** What was written (FIL-4), for whoever may open the file: its versions, its text, and what is different between two of them. docs/agents/written-files.md is the page. */
import { z } from 'zod'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { comparisonOf, ComparisonView, LinesView, lookOf, versionsOf, VersionsView } from '../inbox/file-versions.ts'
import { fileOf } from './file-pages.ts'

const FILE = '/api/v1/areas/:area/files/:file'
const File = z.object({ area: z.string(), file: Id })

export const fileVersionRoutes = [
  route({
    id: 'files.versions',
    method: 'GET',
    path: `${FILE}/versions`,
    who: { kind: 'any_role' },
    feature: 'files',
    summary: 'The versions of a file that a step or an agent has written, the newest first, and the approvals that somebody still has to give and that name this one. For whoever may open the file.',
    params: File,
    answer: VersionsView,
    handle: async (ctx) => versionsOf(ctx.runtime, ctx.area, ctx.caller, await fileOf(ctx, ctx.params.file)),
  }),
  route({
    id: 'files.lines',
    method: 'GET',
    path: `${FILE}/lines`,
    who: { kind: 'any_role' },
    feature: 'files',
    summary: 'The beginning of the text of a file, line by line as a person reads it. For whoever may open the file.',
    params: File,
    answer: LinesView,
    handle: async (ctx) => lookOf(ctx.runtime, ctx.area, await fileOf(ctx, ctx.params.file), ctx.request.signal),
  }),
  route({
    id: 'files.compare',
    method: 'GET',
    path: `${FILE}/compare`,
    who: { kind: 'any_role' },
    feature: 'files',
    summary: 'What is different between two versions of a written file: the lines that went and those that came. For whoever may open both.',
    params: File,
    query: z.object({ /** The other version. Which of the two is asked for first makes no difference. */ with: Id }),
    answer: ComparisonView,
    async handle(ctx) {
      const [one, other] = await Promise.all([fileOf(ctx, ctx.params.file), fileOf(ctx, ctx.query.with)])
      return comparisonOf(ctx.runtime, ctx.area, one, other, ctx.request.signal)
    },
  }),
]
