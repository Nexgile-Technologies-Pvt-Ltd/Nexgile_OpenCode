/** What was written (FIL-4), for whoever may open the file: its versions, its text, and what is different between two of them. docs/agents/written-files.md is the page. */
import { z } from 'zod'
import { Id } from '../http/fields.ts'
import { CLOSED_PAGE, closedPage } from '../http/closed-page.ts'
import { route } from '../http/routes.ts'
import { pageOf, textOf, TextView } from '../inbox/file-text.ts'
import { comparisonOf, ComparisonView, LinesView, lookOf, versionsOf, VersionsView } from '../inbox/file-versions.ts'
import { aboutFile, fileOf } from './file-pages.ts'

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
    handle: async (ctx) => versionsOf(ctx.runtime, ctx.area, ctx.caller, await aboutFile(ctx, ctx.params.file)),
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
    errors: ['conflict', 'unavailable'],
    handle: async (ctx) => lookOf(ctx.runtime, ctx.area, await fileOf(ctx, ctx.params.file), ctx.request.signal),
  }),
  route({
    id: 'files.text',
    method: 'GET',
    path: `${FILE}/text`,
    who: { kind: 'any_role' },
    feature: 'files',
    summary: 'A page of HTML, or a file of JSON or XML, as it is written: its beginning, to look at before it leaves. Of a file that was not written because a value does not fit its shape, what came, with each place that does not fit. For whoever may open the file.',
    params: File,
    answer: TextView,
    errors: ['conflict', 'unavailable'],
    handle: async (ctx) => textOf(ctx.runtime, ctx.area, await fileOf(ctx, ctx.params.file)),
  }),
  route({
    id: 'files.shown',
    method: 'GET',
    path: `${FILE}/shown`,
    who: { kind: 'any_role' },
    feature: 'files',
    summary: 'A page of HTML as a browser shows it, for whoever may open the file. The page is closed: it has no program, no origin of its own and no network, its links lead nowhere, and nothing can be sent from it. Only a frame gets it so; whoever opens the address by itself saves it.',
    params: File,
    answer: { own: 'The page as `text/html` with a policy that closes it', type: CLOSED_PAGE },
    errors: ['conflict', 'unavailable'],
    async handle(ctx) {
      const found = await fileOf(ctx, ctx.params.file)
      return closedPage(ctx.request, await pageOf(ctx.runtime, ctx.area, found), found.file.name)
    },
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
    errors: ['conflict'],
    async handle(ctx) {
      const [one, other] = await Promise.all([fileOf(ctx, ctx.params.file), fileOf(ctx, ctx.query.with)])
      return comparisonOf(ctx.runtime, ctx.area, one, other, ctx.request.signal)
    },
  }),
]
