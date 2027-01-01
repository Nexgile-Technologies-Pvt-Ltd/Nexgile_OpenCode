/**
 * Files that somebody handed in to try a draft with (FIL-1, docs/agents/try-a-draft.md, "Files"): a PDF or a photo for a field of the input, or
 * for a question of the try. They belong to the project, so the next try can take the same one, and are deleted after 30 days.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/try-files:
 *
 * GET     /                studio.tryFiles.list     studio.project.view   the newest first
 * POST    /?name=          studio.tryFiles.add      studio.package.edit   the bytes of one file
 * DELETE  /:fileId         studio.tryFiles.delete   studio.package.edit
 * GET     /:fileId/text    studio.tryFiles.text     studio.package.edit   what stands in it, for the test that is made from a try
 *
 * A file that somebody made up is none of these: it is its name and its text, as in a test of the package, and stands in the try itself.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_TRY_FILE_LIMITS = {
  /** Bytes of one file. A Runtime fetches it for a try. */
  fileBytes: 20 * 1024 * 1024,
  /** Files of a project, and their bytes. */
  files: 100,
  bytes: 200 * 1024 * 1024,
  /** Days after which a file is deleted. */
  days: 30,
  /** Files of one input or answer. */
  perInput: 50,
  /** Signs of the text of a file that a test takes. */
  textChars: 100_000,
} as const
const L = STUDIO_TRY_FILE_LIMITS

/** A file in the input of a try, in that of one step or in an answer: at the place `path` of the value, which has nothing there. */
export const StudioTryFile = z.strictObject({
  path: z.array(z.union([z.string().max(200), z.number().int().min(0).max(1_000)])).min(1).max(20),
  name: z.string().min(1).max(300).refine(noBidiControls, BIDI_CONTROLS_MESSAGE),
  /** It is made up, and this is its text. With neither this nor `file` nobody can read anything in it, as in a photo. */
  text: z.string().max(L.textChars).optional(),
  /** It was handed in. */
  file: Id.optional(),
}).refine(({ text, file }) => text === undefined || file === undefined, 'is made up or was handed in, not both')
export type StudioTryFile = z.infer<typeof StudioTryFile>
export const StudioTryFiles = z.array(StudioTryFile).max(L.perInput)

export const StudioKeptFile = z.strictObject({
  id: Id,
  name: z.string(),
  /** By its name. The Runtime looks at the content. */
  type: z.string(),
  bytes: z.number().int().min(1),
  addedBy: StudioPerson.nullable(),
  addedAt: Timestamp,
  goneAt: Timestamp,
})
export type StudioKeptFile = z.infer<typeof StudioKeptFile>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FileParams = z.strictObject({ orgId: Id, projectId: Id, fileId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/projects/:projectId/try-files'

export const STUDIO_TRY_FILE_ROUTES = {
  'studio.tryFiles.list': defineRoute({ id: 'studio.tryFiles.list', method: 'GET', path: PATH, params: ProjectParams, response: z.strictObject({ files: z.array(StudioKeptFile).max(L.files) }), ...studioRead }),
  'studio.tryFiles.add': defineRoute({
    id: 'studio.tryFiles.add', method: 'POST', path: PATH, params: ProjectParams, query: z.strictObject({ name: z.string().min(1).max(300) }), response: StudioKeptFile, status: 201,
    // whatever the browser takes it for: its name says the kind, and the Runtime looks into it
    rawBody: { contentTypes: ['application/octet-stream'], timeoutSeconds: 100 }, maxBodyBytes: L.fileBytes, idempotency: { refuse: 'the same file twice is two files, and each can be deleted' }, ...studioWrite,
  }),
  'studio.tryFiles.delete': defineRoute({ id: 'studio.tryFiles.delete', method: 'DELETE', repeatable: true, path: `${PATH}/:fileId`, params: FileParams, response: z.strictObject({}), ...studioWrite }),
  'studio.tryFiles.text': defineRoute({ id: 'studio.tryFiles.text', method: 'GET', path: `${PATH}/:fileId/text`, params: FileParams, response: z.strictObject({ name: z.string(), text: z.string() }), answerSeconds: 100, ...studioWrite }),
} as const
