/** Files (FIL-1): what people and programs hand in to begin a run with, and every file of a case, to be seen and saved. docs/agents/files.md is the page. */
import { type FileProblem, type FileRefused, isGone, MOST_OF_A_FILE } from '@nexgile/agent-runtime/files'
import { type FileGiver, type FileRow, listChatAgents, loadFile } from '@nexgile/agent-runtime/store'
import { hasOpenStart } from '@nexgile/agent-runtime/triggers'
import { INFORMATION_CLASSES } from '@nexgile/agent-spec/classes'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { type Caller, isProgramKey } from '../http/caller.ts'
import { whoHears } from '../http/downloads.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { fileIsShut, type Found, GivenFile, givenFile, isShut, savedAs, viewOfFile } from '../inbox/given-file.ts'
import { readableFile } from '../inbox/readable-file.ts'
import { classStated } from './classes.ts'
import { MAY_START, rolesOf, seesAllRuns } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'

const FILES = '/api/v1/areas/:area/files'
const FilePath = z.object({ area: z.string(), file: Id })
const BYTES = { type: 'application/octet-stream', max: MOST_OF_A_FILE }
/** The answer to the last bytes of a file waits so long for the look into it, so that most senders do not have to ask again. */
const PATIENCE_MS = 10_000

const CODES: Record<FileProblem, HttpErrorCode> = {
  file_empty: 'bad_request',
  file_too_large: 'too_large',
  file_name: 'bad_request',
  too_many_files: 'too_many',
  area_full: 'conflict',
  runtime_full: 'conflict',
  file_unknown: 'not_found',
  other_place: 'conflict',
  more_than_said: 'bad_request',
  file_used: 'conflict',
  place_unknown: 'bad_request',
  link_refused: 'unprocessable',
  link_not_looked_at: 'unprocessable',
  link_away: 'unavailable',
}
/** Of a link, the reason says what the system said: `link_not_there`. */
export const refusedFile = ({ reason, message, why }: FileRefused): HttpError =>
  new HttpError(CODES[reason], message, { reason: reason === 'link_refused' ? `link_${why}` : reason, ...(reason === 'link_away' && { headers: { 'retry-after': '15' } }) })

/** How long the body is that comes with this request, for whoever has not said it. */
export function lengthOf(request: Request): number {
  const length = request.headers.get('content-length')
  if (length === null) throw new HttpError('bad_request', 'The query of the request is wrong: size: is missing, and the request does not say how long it is.', { fields: [{ field: 'size', message: 'is missing, and the request does not say how long it is' }] })
  return Number(length)
}

/** Whether a start is open to somebody with these roles, or an agent talks with them. */
const opensToThem = ({ settings, store }: Runtime, area: string, roles: ReadonlySet<string>): Promise<boolean> =>
  store.inArea(area, async (tx) => (await hasOpenStart(tx, roles)) || (hasFeature(settings, area, 'chat') && (await listChatAgents(tx)).some(({ openTo }) => openTo.some((role) => roles.has(role)))), 'files.giver')

/** Who hands in a file, if they may start anything here at all. A file that nobody could begin a run with would only lie there. */
export async function giverOf(runtime: Runtime, caller: Caller, area: string): Promise<FileGiver> {
  const roles = rolesOf(caller, area)
  if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
  const may = isProgramKey(caller) || MAY_START.some((role) => roles.has(role)) || (caller.kind === 'person' && (await opensToThem(runtime, area, roles)))
  // somebody with a role of a package alone does not hear what else there is in the area
  if (!may && !seesAllRuns(caller, area)) throw new HttpError('not_found', 'There is no start and no agent here that is open to you.')
  if (!may) throw new HttpError('forbidden', `This needs the role ${MAY_START.join(' or ')} in this area.`)
  return { kind: caller.kind === 'person' ? 'person' : 'api', id: caller.id }
}

type Context = Pick<RouteContext<unknown>, 'runtime' | 'area' | 'caller'>

async function fileOf({ runtime, area, caller }: Context, id: string): Promise<Found> {
  const found = await givenFile(runtime, area, caller, id)
  if (!found) throw new HttpError('not_found', 'This does not exist here, or it is not for you.')
  return found
}

/** What became of the bytes that were sent. The last ones bring somebody to look into the file. */
async function afterBytes({ runtime, area, pieces }: Context & { pieces: AsyncIterable<Uint8Array> }, by: FileGiver, id: string, from: number) {
  const result = await runtime.files.receive({ areaId: area, id, by, from, bytes: pieces })
  if (result.kind === 'refused') throw refusedFile(result)
  return viewOfFile(runtime, area, { kind: 'start', file: await runtime.files.whenLookedAt(area, result.file, PATIENCE_MS) })
}

export const fileRoutes = [
  route({
    id: 'files.begin',
    method: 'POST',
    path: FILES,
    who: { kind: 'any_role', programKey: ['files'] },
    feature: 'files',
    summary: 'Takes in a file with which a run will begin, or its first bytes. The answer has its number, which the input of the start names, and says how much is here. Send no bytes at first to be able to go on after a break. For an operator, a builder, and who has a role that a start is open to or with which an agent talks.',
    query: z.object({
      name: z.string().min(1).max(1000),
      /** Of the whole file, in bytes. Left out: the file is what comes with this request. */
      size: z.coerce.number().int().min(0).optional(),
      /** SHA-256 of the whole file, in hexadecimal. When something else arrives, the file is refused. */
      digest: z.string().regex(/^[0-9a-fA-F]{64}$/, 'is not a SHA-256 in hexadecimal: 64 signs').transform((v) => v.toLowerCase()).optional(),
      /** What the sender thinks it is. The Runtime looks for itself. */
      type: z.string().max(200).optional(),
      /** The class of its information, such as `protected`, where the area has rules for classes. A marking in the file can say a higher one. */
      class: z.enum(INFORMATION_CLASSES).optional(),
    }),
    pieces: BYTES,
    answer: GivenFile,
    status: 201,
    errors: ['conflict', 'too_many'],
    async handle(ctx) {
      const { runtime, area, caller, request, query } = ctx
      const by = await giverOf(runtime, caller, area)
      // another copy of the Runtime may have changed how large a file can be a moment ago
      await runtime.areaSettings.look()
      const begun = await runtime.files.begin({ areaId: area, by, ...query, class: classStated(runtime, area, query.class), size: query.size ?? lengthOf(request) })
      if (begun.kind === 'refused') throw refusedFile(begun)
      return afterBytes(ctx, by, begun.file.id, 0)
    },
  }),
  route({
    id: 'files.link',
    method: 'POST',
    path: `${FILES}/links`,
    who: { kind: 'any_role', programKey: ['files'] },
    feature: 'files',
    summary: 'Takes a file by the way to it in a system that this area knows, such as SharePoint or S3 (`linkPlaces` of the area). One that is no larger than the area takes comes in as a copy. A larger one stays there, and the Runtime reads only the parts that are needed. The answer has the number of the file, which the input of the start names.',
    body: z.strictObject({
      /** The name of the place in the settings of the area. The form of a start and the page of an agent say which there are. */
      place: z.string().min(1).max(64),
      /** The way to the file below that place, such as `Hall 2/measurements.csv`, or its whole address. */
      path: z.string().trim().min(1).max(2000),
      /** The class that whoever hands it in says, such as `protected`. A marking in the file can say a higher one. */
      class: z.enum(INFORMATION_CLASSES).optional(),
    }),
    answer: GivenFile,
    status: 201,
    errors: ['too_large', 'too_many', 'conflict', 'unprocessable', 'unavailable'],
    async handle({ runtime, area, caller, body, request }) {
      const by = await giverOf(runtime, caller, area)
      await runtime.areaSettings.look()
      const linked = await runtime.files.link({ areaId: area, by, place: body.place, at: body.path, class: classStated(runtime, area, body.class), signal: request.signal })
      if (linked.kind === 'refused') throw refusedFile(linked)
      return viewOfFile(runtime, area, { kind: 'start', file: await runtime.files.whenLookedAt(area, linked.file, PATIENCE_MS) })
    },
  }),
  route({
    id: 'files.go_on',
    method: 'PATCH',
    path: `${FILES}/:file`,
    who: { kind: 'any_role', programKey: ['files'] },
    feature: 'files',
    summary: 'Takes the next bytes of a file, which begin where the last ones ended (`received`). After a break, files.get says how much has arrived. The answer to the last ones says what a look into the file has found.',
    params: FilePath,
    query: z.object({ /** The place in the file at which these bytes begin. */ from: z.coerce.number().int().min(0) }),
    pieces: BYTES,
    answer: GivenFile,
    errors: ['conflict'],
    handle: async (ctx) => afterBytes(ctx, await giverOf(ctx.runtime, ctx.caller, ctx.area), ctx.params.file, ctx.query.from),
  }),
  route({
    id: 'files.drop',
    method: 'DELETE',
    path: `${FILES}/:file`,
    who: { kind: 'any_role', programKey: ['files'] },
    feature: 'files',
    summary: 'Deletes a file that the caller has handed in and that no run has begun with.',
    params: FilePath,
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params }) {
      const result = await runtime.files.drop(area, params.file, await giverOf(runtime, caller, area))
      if (result.kind === 'refused') throw refusedFile(result)
    },
  }),
  route({
    id: 'files.get',
    method: 'GET',
    path: `${FILES}/:file`,
    who: { kind: 'any_role', programKey: ['files', 'start'] },
    summary: 'What a file is, and how much of it is here: one with which a run began or will begin, or one that a person gave with an answer. For whoever sees the input or the answer, or decides or answers something that names the file. Before that, for whoever handed it in. Of a knowledge base, for whoever may read the document that is made of it.',
    params: FilePath,
    answer: GivenFile.extend({
      /** A document of a knowledge base is made of it: in which version it is opened there. Null: it is no file of a base. */
      base: z.object({ id: z.string(), title: z.string(), document: z.object({ name: z.string(), title: z.string(), version: z.int(), /** Whether that version is the one that answers. */ isNow: z.boolean() }) }).nullable(),
    }),
    async handle(ctx) {
      const { runtime, area, caller } = ctx
      const found = await readableFile(runtime, area, caller, ctx.params.file)
      if (!found) throw new HttpError('not_found', 'This does not exist here, or it is not for you.')
      const of = found.kind === 'start' ? found.ofBase : undefined
      // whoever asks for a file that waits brings somebody to look into it, also after a stop of the program
      const view = await viewOfFile(runtime, area, found.kind === 'start' ? { ...found, file: await runtime.files.whenLookedAt(area, found.file, PATIENCE_MS) } : found)
      return { ...view, base: of ? { id: of.base, title: of.title, document: { name: of.name, title: of.document, version: of.version, isNow: of.isNow } } : null }
    },
  }),
  route({
    id: 'files.content',
    method: 'GET',
    path: `${FILES}/:file/content`,
    who: { kind: 'any_role', programKey: ['files', 'start'] },
    summary: 'The file itself, to be saved. It is as it was given, and its name says nothing about what is in it. `lookedBy` of files.get says whether somebody has looked for viruses.',
    params: FilePath,
    answer: { own: 'The bytes of the file, as `application/octet-stream` with its name', type: 'application/octet-stream' },
    errors: ['conflict'],
    handle: async (ctx) => await fileAnswer(ctx.runtime, ctx.area, await fileOf(ctx, ctx.params.file)),
  }),
]

/** The file itself, for whoever may have it: that is asked before. */
export async function fileAnswer(runtime: Runtime, area: string, found: Found): Promise<Response> {
  const { kind, file } = found
  if (isShut(found)) throw fileIsShut()
  const body = kind === 'start' ? await contentOf(runtime, area, file) : await loadFile(runtime.store.objects, area, file)
  if (body === null) {
    runtime.log.error('given_file_lost', { area, run: file.runId, file: file.id })
    throw new HttpError('not_found', 'This file is not there any more as it was given. Whoever runs the Runtime can look for it in the backup of its object store.', { reason: 'file_lost' })
  }
  // of one that somebody made up for a try, its text is here, and no program for a PDF opens that
  return new Response(body as Uint8Array<ArrayBuffer> | ReadableStream, { headers: savedAs(file.told === null ? file.name : `${file.name}.txt`) })
}

/** The bytes as they are read. Null: they are lost. When a later part is lost, the connection breaks, so that nobody takes the beginning for the whole. */
export async function contentOf(runtime: Runtime, area: string, file: FileRow): Promise<ReadableStream<Uint8Array> | null> {
  // before somebody has looked into it, it goes to nobody, also not back
  if (file.state !== 'ready') throw new HttpError('conflict', 'Nobody has looked into this file yet, or it was refused. Nobody gets it.', { reason: 'file_not_ready' })
  return streamOf(runtime.files.read(area, file))
}

/** As `contentOf`, of one that is read already in this way. */
export async function streamOf(bytes: AsyncIterable<Uint8Array>): Promise<ReadableStream<Uint8Array> | null> {
  const told = whoHears()
  const parts = bytes[Symbol.asyncIterator]()
  let next: IteratorResult<Uint8Array>
  try {
    next = await parts.next()
  } catch (err) {
    if (isGone(err)) return null
    throw err
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (next.done) return controller.close()
      controller.enqueue(next.value)
      try {
        next = await parts.next()
      } catch (err) {
        told(err)
        throw err
      }
    },
    cancel: async () => void (await parts.return?.(undefined)),
  }, { highWaterMark: 0 })
}
