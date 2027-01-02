/**
 * The scans and photos in a knowledge base (BLD-4): how much is read on their pages, and where a part of a document stands on the picture of its page. The
 * pages themselves come from `file-pages.ts`, and how much is read is changed with `knowledge_bases.set`.
 */
import { pageOfPlace, placesOf } from '@nexgile/agent-runtime/recognition'
import { READING_LEVELS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { FilePage, mayCorrect, pagesOf, papersIn, viewOfPage } from '../inbox/file-pages.ts'
import { ReaderOfArea, readerNow } from '../inbox/page-found.ts'
import { readableFile } from '../inbox/readable-file.ts'
import { isPrinted } from '../inbox/recognised.ts'
import { asked, at, BasePath, feature, ofDocument, ONE, who } from './knowledge-bases.ts'

export const knowledgeScanRoutes = [
  route({
    id: 'knowledge_bases.scans',
    method: 'GET',
    path: `${ONE}/scans`,
    who,
    feature,
    summary: 'How much is read on the pages that are pictures in the documents of a knowledge base: what the base says, and what the area says for all of them, who reads everything on a page and what that costs, and how many such pages there are. `knowledge_bases.set` changes it. For whoever searches in the base.',
    params: BasePath,
    answer: ReaderOfArea.extend({
      /** What somebody has said for this base. Null: nobody has, and `levelOfArea` counts. */
      level: z.enum(READING_LEVELS).nullable(),
      /** Whether the caller can say it. */
      mayChange: z.boolean(),
      /** For `knowledge_bases.set`: with it, nothing is changed when somebody else was faster. */
      seen: z.string(),
      /** Documents of the newest version that have such pages. They are read again when the level is another one. */
      documents: z.int(),
      pages: z.int(),
      /** On so many of the pages nobody has looked for everything yet. */
      next: z.int(),
    }),
    async handle(ctx) {
      const { runtime, area } = ctx
      if (!hasFeature(runtime.settings, area, 'files')) throw new HttpError('not_found', 'The files are switched off in this area, so nobody reads the pages that are pictures.', { reason: 'no_files' })
      await runtime.areaSettings.look()
      const { reading: level, ...scans } = await asked(runtime.bases.scans(...at(ctx)))
      return { ...(await readerNow(runtime, area)), level, ...scans }
    },
  }),
  route({
    id: 'knowledge_bases.document_place',
    method: 'GET',
    path: `${ONE}/document/place`,
    who,
    feature,
    summary: 'Where a part of a document stands on the picture of its page, or some words of it: of a scan, a photo and a PDF. For whoever searches in the base and may read this document. `files.page_picture` gives the picture of the page of `file`.',
    params: BasePath,
    query: ofDocument.extend({
      /** Its number among the `texts` of the document, from 1. */
      part: z.coerce.number().int().min(1).max(100_000),
      /** Only these words of it, by their places in its text: `12-40`, or several as `12-40,55-80`. */
      at: z.string().max(1000).regex(/^\d{1,7}-\d{1,7}(,\d{1,7}-\d{1,7})*$/, 'is not like 12-40,55-80').optional(),
    }),
    answer: z.object({
      file: Id,
      /** The number of the page among those of the file. */
      page: z.int(),
      /** The middle of each place and its size, in the dots of `view` and turned as its text is. One for each line of the words, or without any words one for the whole part. Empty: nobody knows where on the page. */
      places: z.array(z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })),
      /** What a program has read on the page. Null: the page is no picture, its text stands in the file. */
      view: FilePage.nullable(),
    }),
    errors: ['conflict'],
    async handle(ctx) {
      const { runtime, area, caller, request: { signal } } = ctx
      const { name, version, part: number, at: words } = ctx.query
      const { texts } = await asked(runtime.bases.document(...at(ctx), name, version))
      const part = texts?.[number - 1]
      const file = part && (await asked(runtime.bases.file(...at(ctx), name, version)))
      const found = file?.state === 'ready' && hasFeature(runtime.settings, area, 'files') ? await readableFile(runtime, area, caller, file.id) : null
      const page = part && found ? pageOfPlace(isPrinted(runtime.files, found.file) ? [] : await papersIn(runtime, area, found, signal), part.place) : null
      if (!part || !found || page === null) throw new HttpError('not_found', 'This part stands on no page that can be shown as a picture.', { reason: 'no_picture' })
      const read = (await pagesOf(runtime, area, found)).find((one) => one.page === page)
      const spans = (words?.split(',') ?? []).map((one) => one.split('-').map(Number)).map(([from, to]) => ({ from: from!, to: to! }))
      return { file: found.file.id, page, places: read ? placesOf(read, part.text, spans) : [], view: read ? await viewOfPage(runtime, area, read, await mayCorrect(runtime, area, caller, found)) : null }
    },
  }),
] as const
