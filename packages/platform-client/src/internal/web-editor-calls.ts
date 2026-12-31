/**
 * The editor in the browser (SHW-6, docs/cloud/web-editor.md) between platform-api and a workspace's runner.
 *
 * - `webEditor:open`, `webEditor:state` and `webEditor:close` are called by platform-api's web-editor service only, for the person whom it names after it
 *   checked that they may write in the workspace. An editor belongs to one person: nobody opens somebody else's, whatever their role.
 * - Its page is reached as an app behind a preview address is (preview-calls.ts). `owner` of that token is `webEditorOwner(person)`, and `person` names the
 *   visitor, whom the door looked up: the runner lets the two through only when they are the same person.
 * - POST /internal/v1/runner/editor-settings (`runner.webEditor.settings`): what the person changed in their settings and extensions, kept by the platform.
 *
 * Browser-safe: zod only.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls } from '../schemas/common.ts'
import { WebEditorStatus } from '../schemas/web-editor.ts'

/** The port of the page inside the sandbox of an editor. No other sandbox is asked for it (`onlyOwner`). */
export const WEB_EDITOR_PORT = 8_765

const OWNER = 'editor:'
export const webEditorOwner = (person: string): string => `${OWNER}${person}`
/** The person whose editor an owner is; null: it is an app. */
export const personOfEditor = (owner: string): string | null => (owner.startsWith(OWNER) ? owner.slice(OWNER.length) : null)

/** What of a person's files is kept: the settings files of the editor, by their path below its `User` folder. */
export const WebEditorFileName = z.string().max(120).regex(/^(?:settings|keybindings|tasks)\.json$|^snippets\/[^/\\\p{Cc}]{1,100}\.(?:json|code-snippets)$/u)
export const WebEditorExtensionId = z.string().max(201).regex(/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9_-]*$/)
const Extension = z.strictObject({ version: z.string().min(1).max(80), name: z.string().min(1).max(120).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }) })
export const WEB_EDITOR_FILE_CHARS = 256 * 1024
const FileText = z.string().max(WEB_EDITOR_FILE_CHARS)

/** At most, of all files of a person together. */
export const WEB_EDITOR_KEPT_CHARS = 512 * 1024
export const WEB_EDITOR_KEPT_FILES = 60
export const WEB_EDITOR_KEPT_EXTENSIONS = 200

/** What the platform keeps for a person in an organisation. */
export const WebEditorProfile = z.strictObject({ files: z.record(WebEditorFileName, FileText), extensions: z.record(WebEditorExtensionId, Extension) })
export type WebEditorProfile = z.infer<typeof WebEditorProfile>

/** What changed of it in one workspace; null: it was taken away. */
export const WebEditorChange = z.strictObject({ files: z.record(WebEditorFileName, FileText.nullable()), extensions: z.record(WebEditorExtensionId, Extension.nullable()) })
export type WebEditorChange = z.infer<typeof WebEditorChange>

/** A path in the workspace, as its commands see it. */
const Path = z.string().min(1).max(4_096).startsWith('/')

export const WebEditorOpenArgs = z.strictObject({
  person: z.uuid(),
  /** What to open: a folder, or a file with the folder that holds it. Without both: the folder that was open last, or the workspace's. */
  folder: Path.optional(),
  file: Path.optional(),
  line: z.number().int().min(1).max(10_000_000).optional(),
  column: z.number().int().min(1).max(100_000).optional(),
  /** A new window shows it, so the one that is open stays as it is. */
  anew: z.boolean().optional(),
  /** What the platform keeps for the person; null: nobody could say, so nothing counts as taken away. */
  profile: WebEditorProfile.nullable(),
})
export type WebEditorOpenArgs = z.infer<typeof WebEditorOpenArgs>

/** `page`: the path of the page that shows what was asked for. `isShown`: a window that is open shows it already. */
export const WebEditorOpenResult = z.object({ status: WebEditorStatus, page: z.string().max(12_000).nullable(), isShown: z.boolean() })
export type WebEditorOpenResult = z.infer<typeof WebEditorOpenResult>

export const WebEditorPersonArgs = z.strictObject({ person: z.uuid() })
export type WebEditorPersonArgs = z.infer<typeof WebEditorPersonArgs>

/** The internal route, under `/internal/v1/runner/`. */
export const RUNNER_WEB_EDITOR_ROUTE = 'editor-settings'
export const RunnerWebEditorChange = z.strictObject({ person: z.uuid(), change: WebEditorChange })
export type RunnerWebEditorChange = z.infer<typeof RunnerWebEditorChange>
/** `too_large`: it stays in this workspace only. `not_theirs`: the person has no editor in this workspace (any more). */
export const RunnerWebEditorKept = z.strictObject({ result: z.enum(['kept', 'too_large', 'not_theirs']) })
export type RunnerWebEditorKept = z.infer<typeof RunnerWebEditorKept>
