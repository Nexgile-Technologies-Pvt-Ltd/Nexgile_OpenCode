/** The pages of scans and photos (FIL-2): what was read there, the page as a picture, and a person who says what a word is. docs/agents/files.md is the page. */
import { listRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { tableOf, TableView } from '../inbox/file-table.ts'
import { correctWord, countOfPages, FilePage, FilePageSummary, mayCorrect, pagesOf, PaperInFile, papersOf, pictureOfPage, summaryOf, viewOfPage } from '../inbox/file-pages.ts'
import { filesOfCase, type Found, GivenFile, givenFile } from '../inbox/given-file.ts'
import { runsOf } from '../runs/may-see.ts'

const PAGES = '/api/v1/areas/:area/files/:file/pages'
const Number_ = z.coerce.number().int().min(1).max(100_000)
const Page = z.object({ area: z.string(), file: Id, page: Number_ })
/** One word, or a few that belong together. Two signs that nobody sees are letters in some writings. */
const Seen = z.string().max(200).regex(/^(?:[^\p{Cc}\p{Cf}\p{Cs}]|[\u200c\u200d])*$/u, 'has signs in it that nobody can see')

type Context = Pick<RouteContext<unknown>, 'runtime' | 'area' | 'caller'>
const nothing = (): HttpError => new HttpError('not_found', 'This does not exist here, or it is not for you.')

export async function fileOf({ runtime, area, caller }: Context, id: string): Promise<Found> {
  const found = await givenFile(runtime, area, caller, id)
  if (!found) throw nothing()
  return found
}

export const filePageRoutes = [
  route({
    id: 'runs.files',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/files',
    who: { kind: 'any_role', programKey: ['start'] },
    feature: ['files', 'sealed_box', 'workbench'],
    summary: 'The files of the case to which a run belongs: those with which it began, those that people gave with an answer, and those that agents have made. Only those that the caller may open.',
    params: z.object({ area: z.string(), run: Id }),
    answer: z.object({
      files: z.array(GivenFile),
      /** How many more belong to the case, which the caller may not open. */
      hidden: z.int(),
    }),
    async handle({ runtime, area, caller, params }) {
      const [run] = await runtime.store.inArea(area, (tx) => listRuns(tx, { ids: [params.run], limit: 1, ...runsOf(caller, area) }), 'runs.files')
      if (!run) throw nothing()
      return filesOfCase(runtime, area, caller, run.caseId)
    },
  }),
  route({
    id: 'files.pages',
    method: 'GET',
    path: PAGES,
    who: { kind: 'any_role' },
    feature: ['files', 'sealed_box', 'workbench'],
    summary: 'The pages of a file that are pictures and that a program has read for an agent: how many words, and how many of them a person has to look at; and how many pages the file has. For whoever may open the file.',
    params: z.object({ area: z.string(), file: Id }),
    answer: z.object({
      pages: z.array(FilePageSummary),
      /** How many pages the file has, also those with a text of their own. Null: no page of it can be shown, or nobody can open it. */
      count: z.int().nullable(),
      /** The photos, scans and PDFs in an archive or on an email, in their order. Their pages have one row of numbers together. Empty for every other file. */
      papers: z.array(PaperInFile),
      /** The program that prints a file of Word or PowerPoint, so that its pages can be shown, gives no answer now. Ask again in a moment. */
      isAway: z.boolean(),
    }),
    async handle(ctx) {
      const found = await fileOf(ctx, ctx.params.file)
      const [pages, { count, isAway }, papers] = await Promise.all([pagesOf(ctx.runtime, ctx.area, found), countOfPages(ctx.runtime, ctx.area, found, ctx.request.signal), papersOf(ctx.runtime, ctx.area, found, ctx.request.signal)])
      return { pages: pages.map(summaryOf), count: papers.length > 0 ? papers.reduce((sum, paper) => sum + paper.count, 0) : count, papers, isAway }
    },
  }),
  route({
    id: 'files.page',
    method: 'GET',
    path: `${PAGES}/:page`,
    who: { kind: 'any_role' },
    feature: 'files',
    summary: 'What a program has read on one page of a scan or a photo: each word with its place and whether it is sure.',
    params: Page,
    answer: FilePage,
    async handle(ctx) {
      const { runtime, area, caller, params } = ctx
      const found = await fileOf(ctx, params.file)
      const page = (await pagesOf(runtime, area, found)).find((one) => one.page === params.page)
      if (!page) throw new HttpError('not_found', 'No agent has read this page as a picture yet.', { reason: 'not_read' })
      return viewOfPage(runtime, area, page, await mayCorrect(runtime, area, caller, found))
    },
  }),
  route({
    id: 'files.page_picture',
    method: 'GET',
    path: `${PAGES}/:page/picture`,
    who: { kind: 'any_role' },
    feature: ['files', 'sealed_box', 'workbench'],
    summary: 'One page of a photo, a scan or a PDF as a picture. It is drawn anew: nothing of the file goes along but what is to be seen.',
    params: Page,
    query: z.object({ /** The longer side of the picture has at most so many dots. */ side: z.coerce.number().int().min(100).max(3000).default(2000) }),
    answer: { own: 'The page as `image/webp`' },
    errors: ['conflict', 'unavailable'],
    handle: async (ctx) => pictureOfPage(ctx.runtime, ctx.area, await fileOf(ctx, ctx.params.file), ctx.params.page, ctx.query.side, ctx.request.signal),
  }),
  route({
    id: 'files.table',
    method: 'GET',
    path: '/api/v1/areas/:area/files/:file/table',
    who: { kind: 'any_role' },
    feature: ['files', 'sealed_box', 'workbench'],
    summary: 'The first rows of a workbook or of a table that is written as text, as they are shown to somebody who opens the file. For whoever may open the file.',
    params: z.object({ area: z.string(), file: Id }),
    query: z.object({ /** By its place among those that are shown. */ sheet: z.coerce.number().int().min(1).max(1000).default(1) }),
    answer: TableView,
    async handle(ctx) {
      const { runtime, area, params, query } = ctx
      return tableOf(runtime, area, await fileOf(ctx, params.file), query.sheet, ctx.request.signal)
    },
  }),
  route({
    id: 'files.correct_word',
    method: 'POST',
    path: `${PAGES}/:page/words/:word`,
    who: { kind: 'any_role', people: true },
    feature: 'files',
    summary: 'A person has looked at a word of a scan or a photo, and says what stands there. Agents read it so from then on, and the record of the run says who has said it. For an operator, and for whoever is asked something that names the file.',
    params: Page.extend({ word: Number_ }),
    body: z.object({
      /** The word as the person has seen it, and the `at` of its `corrected`. When somebody has corrected it meanwhile, nothing is changed. */
      was: z.string().max(1000),
      since: z.string().max(40).nullable().default(null),
      /** What stands in the picture. The same as `was`: it was read rightly. Empty: no word stands there. */
      now: z.string().transform((text) => text.replace(/\s+/g, ' ').trim()).pipe(Seen),
    }),
    answer: FilePage,
    errors: ['conflict'],
    async handle(ctx) {
      const { runtime, area, caller, params: { file, page, word }, body } = ctx
      const found = await fileOf(ctx, file)
      if (caller.kind !== 'person' || !(await mayCorrect(runtime, area, caller, found))) throw new HttpError('forbidden', 'You can look at this file. Only an operator, and whoever is asked something about it, says what a word in it is.')
      const done = await correctWord(runtime, area, caller.id, found, { page, word, ...body })
      if (done.kind === 'unknown') throw nothing()
      if (done.kind === 'changed') throw new HttpError('conflict', 'Somebody else has corrected this word meanwhile. Look at it again.', { reason: 'word_changed' })
      return viewOfPage(runtime, area, done.page, true)
    },
  }),
]
