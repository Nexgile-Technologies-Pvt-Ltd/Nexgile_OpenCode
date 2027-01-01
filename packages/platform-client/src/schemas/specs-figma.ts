/**
 * DSI-5 (#1099): the files in Figma whose frames a project's requirements show (docs/specs/figma-frames.md).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/figma                                       specs.figma.get         specs.project.view
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/figma/settings                              specs.figma.update      specs.project.manage
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/figma/files                                 specs.figma.addFile     knowledge.connect (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/figma/files/:fileId/ask                     specs.figma.askFile     specs.project.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/figma/files/:fileId                         specs.figma.removeFile  knowledge.connect
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/figma/frames/:frameId/versions/:version/picture  specs.figma.picture  specs.project.view (302)
 * POST   /api/v1/webhooks/figma/:hookId                                                           webhooks.figma          (Figma, with the webhook's passcode)
 *
 * An Owner or Admin of the organisation chooses the files, by their links, among those that the account of a connection of
 * the kind `figma` sees. A frame of a chosen file becomes a source of a requirement by its link (`specs.sources.create`,
 * kind `frame`). Nexgile keeps what a frame shows and its picture, so a person with a role on the project sees them
 * without a right in Figma, and nobody else does.
 *
 * Figma allows few readings of a frame, so a frame is read when it is named and when its file changed. Figma says so
 * itself where the connection's token may make a webhook (`hears`); otherwise the file is asked for once a day, or when
 * somebody presses **Ask now**.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { KNOWLEDGE_CONNECTION_LIMITS } from './knowledge-connections.ts'
import { KNOWLEDGE_CONNECTION_STATES } from './limits-and-names.ts'

export const FIGMA_LIMITS = {
  /** Files that one project reads frames of. */
  filesPerProject: 20,
  /** Frames of one file that sources name. */
  framesPerFile: 200,
  linkChars: 2000,
  nameChars: 300,
  /** Differences of two versions of a frame that an answer names. */
  differences: 50,
  differenceChars: 500,
  /** The largest picture that is kept. */
  pictureBytes: 20 * 1024 * 1024,
  /** Times a person may ask Figma at once, in an hour. */
  asksPerHour: 30,
  /** The largest message of Figma's webhook. */
  webhookBytes: 256 * 1024,
} as const

const L = FIGMA_LIMITS
const NODE = /^I?\d+[:-]\d+(?:;\d+[:-]\d+)*$/

export interface FigmaPlace {
  /** The file's key; of a link into a branch, the branch's. */
  key: string
  /** The frame, as Figma's API names it (`12:34`); null when the link names none. */
  node: string | null
}

/** The file and the frame that a link of Figma leads to; null when it is no such link. */
export function figmaPlaceOf(link: string): FigmaPlace | null {
  const text = link.trim()
  if (text.length > L.linkChars || !URL.canParse(text)) return null
  const url = new URL(text)
  if (url.protocol !== 'https:' || !/^(?:www\.)?figma\.com$/.test(url.hostname) || url.username || url.password) return null
  const [kind, file, branch, branchKey] = url.pathname.split('/').filter(Boolean)
  if (!['file', 'design', 'proto'].includes(kind ?? '')) return null
  const key = branch === 'branch' && branchKey ? branchKey : file
  if (!key || !/^[A-Za-z0-9_-]{1,128}$/.test(key)) return null
  const node = url.searchParams.get('node-id')?.trim() ?? ''
  return { key, node: node.length <= 200 && NODE.test(node) ? node.replaceAll('-', ':') : null }
}

/** The address that opens a file, or a frame in it. */
export const figmaUrlOf = ({ key, node }: FigmaPlace): string => `https://www.figma.com/design/${key}${node ? `?node-id=${node.replaceAll(':', '-')}` : ''}`

/**
 * What is with a file. `followed`: it is asked for; `waiting`: Figma asked us to wait (`waitUntil`); `paused`: the
 * connection is; `failing`: the last question had no answer (`problem`); `closed`: the account does not see the file (any
 * more); `disconnected`: its connection was taken away. What was read stays in each of them.
 */
export const FIGMA_FILE_STATES = ['followed', 'waiting', 'paused', 'failing', 'closed', 'disconnected'] as const
export type FigmaFileState = (typeof FIGMA_FILE_STATES)[number]

export const FigmaFile = z.strictObject({
  id: Id,
  name: z.string().max(L.nameChars),
  url: z.string().max(L.linkChars),
  connection: z.strictObject({ id: Id, name: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.nameChars) }).nullable(),
  state: z.enum(FIGMA_FILE_STATES),
  /** A word of `KNOWLEDGE_CONNECTION_PROBLEMS`, or `file_closed`; null while the last question was answered. */
  problem: z.string().max(60).nullable(),
  waitUntil: Timestamp.nullable(),
  /** When Figma answered last. */
  askedAt: Timestamp.nullable(),
  /** When it is asked next; null while no source shows a frame of the file. */
  nextAskAt: Timestamp.nullable(),
  /** Figma tells us of changes itself. */
  hears: z.boolean(),
  /** Frames that sources name. */
  frames: z.number().int().min(0),
  createdAt: Timestamp,
})
export type FigmaFile = z.infer<typeof FigmaFile>

export const FigmaOfProject = z.strictObject({
  files: z.array(FigmaFile).max(L.filesPerProject),
  /** Only a frame that is marked ready for development in Figma can become a source. */
  readyOnly: z.boolean(),
  /** The kill switch `specs.figma_frames`. */
  enabled: z.boolean(),
  allowed: z.array(z.enum(['choose', 'manage'])).max(2),
  /** For who may choose: the organisation's connections to Figma. */
  connections: z.array(z.strictObject({ id: Id, name: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.nameChars), state: z.enum(KNOWLEDGE_CONNECTION_STATES) })).max(KNOWLEDGE_CONNECTION_LIMITS.perOrg),
})
export type FigmaOfProject = z.infer<typeof FigmaOfProject>

/** Why a file was refused (`details.reason` of a 409, or of a detail of a 400). */
export const FIGMA_FILE_REASONS = ['not_a_link', 'file_closed', 'already_there', 'connection_paused', 'connection_failed', 'wait'] as const
export type FigmaFileReason = (typeof FIGMA_FILE_REASONS)[number]

/** `link`: the file's address, or that of anything in it. */
export const FigmaFileAddBody = z.strictObject({ connectionId: Id, link: z.string().trim().min(1).max(L.linkChars) })
export type FigmaFileAddBody = z.infer<typeof FigmaFileAddBody>
export const FigmaFileResult = z.strictObject({ file: FigmaFile })
export type FigmaFileResult = z.infer<typeof FigmaFileResult>
export const FigmaSettingsBody = z.strictObject({ readyOnly: z.boolean() })
export type FigmaSettingsBody = z.infer<typeof FigmaSettingsBody>

/**
 * What differs between two versions of a frame: `text` its words; `state` a state or property of a part (`State: Error`);
 * `component` another component; `added`, `removed` a part; `look` colours, lines, letters or effects; `size`, `place` by
 * more than a few pixels.
 */
export const FRAME_DIFFERENCES = ['text', 'state', 'component', 'added', 'removed', 'look', 'size', 'place'] as const
export type FrameDifferenceKind = (typeof FRAME_DIFFERENCES)[number]
export const FrameDifference = z.strictObject({
  what: z.enum(FRAME_DIFFERENCES),
  /** The part's name in Figma, or the words in it. */
  part: z.string().max(200),
  before: z.string().max(L.differenceChars).nullable(),
  after: z.string().max(L.differenceChars).nullable(),
})
export type FrameDifference = z.infer<typeof FrameDifference>

/** One version of a frame, as it was read. */
export const FrameVersion = z.strictObject({
  version: z.number().int().min(1),
  readAt: Timestamp,
  width: z.number().int().min(0),
  height: z.number().int().min(0),
  /** `waiting`: Figma has not made it yet; `none`: it made none, or one that is too large to keep. */
  picture: z.enum(['waiting', 'here', 'none']),
})
export type FrameVersion = z.infer<typeof FrameVersion>

/** `waiting`: the frame was not read yet; `same`; `changed`: it shows something else than what the place rests on; `gone`. */
export const FRAME_SOURCE_STATES = ['waiting', 'same', 'changed', 'gone'] as const
export type FrameSourceState = (typeof FRAME_SOURCE_STATES)[number]

/** The frame that a source of the kind `frame` names. */
export const RequirementSourceFrame = z.strictObject({
  frameId: Id,
  fileName: z.string().max(L.nameChars),
  fileState: z.enum(FIGMA_FILE_STATES),
  state: z.enum(FRAME_SOURCE_STATES),
  /** Marked ready for development in Figma when it was read last; null before. */
  ready: z.boolean().nullable(),
  /** What the place rests on: null before the frame was read. */
  seen: FrameVersion.nullable(),
  /** Of a `changed` one: what the frame shows now. */
  now: FrameVersion.nullable(),
  changedAt: Timestamp.nullable(),
  differences: z.array(FrameDifference).max(L.differences),
  /** All of them; `differences` names the first ones. */
  differenceCount: z.number().int().min(0),
  /** While Figma lets us wait: until when. */
  waitUntil: Timestamp.nullable(),
})
export type RequirementSourceFrame = z.infer<typeof RequirementSourceFrame>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FileParams = ProjectParams.extend({ fileId: Id })
const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/figma'
const own = { auth: 'session', scope: 'org' } as const

export const SPECS_FIGMA_ROUTES = {
  'specs.figma.get': defineRoute({ ...own, id: 'specs.figma.get', method: 'GET', path: base, params: ProjectParams, response: FigmaOfProject }),
  'specs.figma.update': defineRoute({ ...own, id: 'specs.figma.update', method: 'PUT', path: `${base}/settings`, params: ProjectParams, body: FigmaSettingsBody, response: FigmaOfProject }),
  'specs.figma.addFile': defineRoute({ ...own, id: 'specs.figma.addFile', method: 'POST', path: `${base}/files`, params: ProjectParams, body: FigmaFileAddBody, response: FigmaFileResult, status: 201, idempotency: 'supported' }),
  /** Asks Figma at once whether the file changed. */
  'specs.figma.askFile': defineRoute({ ...own, id: 'specs.figma.askFile', method: 'POST', path: `${base}/files/:fileId/ask`, params: FileParams, response: FigmaFileResult }),
  /** The sources that name a frame of it stay, with what was read last; nothing is asked any more. */
  'specs.figma.removeFile': defineRoute({ ...own, id: 'specs.figma.removeFile', method: 'DELETE', path: `${base}/files/:fileId`, params: FileParams, response: z.undefined(), status: 204 }),
  'specs.figma.picture': defineRoute({
    ...own,
    id: 'specs.figma.picture',
    method: 'GET',
    path: `${base}/frames/:frameId/versions/:version/picture`,
    params: ProjectParams.extend({ frameId: Id, version: z.coerce.number().int().min(1).max(1_000_000) }),
    response: { kind: 'redirect' },
    status: 302,
  }),
  'webhooks.figma': defineRoute({
    id: 'webhooks.figma',
    method: 'POST',
    path: '/api/v1/webhooks/figma/:hookId',
    params: z.strictObject({ hookId: Id }),
    // Figma takes only a 200 for received, and sends the message again otherwise
    response: z.strictObject({}),
    idempotency: { byHandler: 'a message only says that a file changed, which is then read from Figma: the same one twice changes nothing' },
    maxBodyBytes: FIGMA_LIMITS.webhookBytes,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
} as const
