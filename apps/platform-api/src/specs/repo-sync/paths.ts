/**
 * The paths an export may write (SPC-13 step 1), checked for every file before any call to the Git host, so a
 * document can never write a CI workflow or a file outside the spec folders:
 *
 * - a relative POSIX path of at most 400 characters: no leading `/`, no `..`, `.` or empty segment, no backslash or
 *   control character, no `.git` segment, nothing under `.github/` (or, RUN-19, GitLab's `.gitlab/`: CI includes,
 *   templates and `CODEOWNERS`);
 * - and either a `.md` file under the specs root or the steering root, a skill's `.nexgile/skills/<name>/SKILL.md`
 *   (SSK-1, `<name>` of the project document name rule), a feature's `.nexgile/features/<name>.md` (DOC-1.3, the same
 *   name rule, nothing deeper) and `.nexgile/features/sources.json` (RUL-1), or a spec's `workflow.json` or `sources.json` (TRC-1)
 *   (`<specs root>/<slug>/workflow.json`), or a system design document's own export path (SPC-09, a `.md` file outside
 *   the specs root), or the folders of the specification (DOC-7), `contents.md` and `contents.json` right under the specs root, or an image of a spec's document (SPC-17): `<specs root>/<slug>/assets/<attachment id>-<safe name>`,
 *   the name made only of `A-Z a-z 0-9 . _ -` (`safeAssetName`), so it can never leave the spec's folder;
 * - or a page of Knowledge (KNW-2): a `.md` file under `.nexgile/knowledge/`, and a picture of one in an `assets/` folder there;
 * - or an API contract of a spec (DSI-1): `<specs root>/<slug>/api/<file name>`, a `.yaml`, `.yml` or `.json` name of the
 *   same characters (`isContractName`), nothing deeper.
 *
 * Anything else is 422 `path_not_allowed` naming the path.
 */
import { REPO_SYNC_LIMITS } from '@nexgile/platform-client'
import { isContractName } from '@nexgile/spec-model/contracts/files'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { isProjectDocName } from '@nexgile/spec-model/project-docs'
import { FEATURES_ROOT } from '@nexgile/spec-model/features'
import { KNOWLEDGE_EXPORT_ROOT } from '@nexgile/spec-model/knowledge-tree'
import { SKILL_FILE, SKILLS_ROOT } from '@nexgile/spec-model/skills'
import { ApiError } from '../../http/errors.ts'
import { attachmentIdOfAssetPath } from '../attachment-names.ts'

/** The file of a spec's sources (TRC-1), and of the features' (RUL-1). Here, since the layout and the sources both name it. */
export const SOURCES_FILE = 'sources.json'
/** DOC-7: the folders of the specification and their index, beside the spec folders. */
export const CONTENTS_FILE = 'contents.json'
export const INDEX_FILE = 'contents.md'
/** SGN-11: who signed the approvals of a spec, in its folder. It is made for each export, and an import passes it over. */
export const SIGNATURES_FILE = 'signatures.md'

export interface ExportRoots {
  specsRoot: string
  steeringRoot: string
  /** The export paths of the project's system design documents (SPC-09), each already one of the allowed shapes. */
  designPaths?: ReadonlySet<string>
}

/** The folder a path is in; `''` for one at the top. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** Why `path` is not a safe relative path, or null. */
export function unsafePathReason(path: string): string | null {
  if (path.length === 0 || path.length > REPO_SYNC_LIMITS.pathChars) return `is not 1 to ${REPO_SYNC_LIMITS.pathChars} characters`
  if (path.startsWith('/')) return 'starts with /'
  if (/[\\\x00-\x1f\x7f]/.test(path)) return 'holds a backslash or a control character'
  const segments = path.split('/')
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return 'has an empty, . or .. segment'
  if (segments.some((s) => s.toLowerCase() === '.git')) return 'has a .git segment'
  if (segments[0]!.toLowerCase() === '.github') return 'is under .github/'
  if (segments[0]!.toLowerCase() === '.gitlab') return 'is under .gitlab/'
  return null
}

const under = (root: string, path: string) => path.startsWith(`${root}/`)

/** Whether `path` is one an export may write (see the file comment). */
export function exportPathAllowed(path: string, roots: ExportRoots): boolean {
  if (unsafePathReason(path) !== null) return false
  for (const root of [roots.specsRoot, roots.steeringRoot]) {
    if (unsafePathReason(root) !== null) return false
  }
  if (roots.designPaths?.has(path) && path.endsWith('.md') && !under(roots.specsRoot, path)) return true
  // a skill (SSK-1): <skills root>/<name>/SKILL.md, and nothing else of its folder
  if (under(SKILLS_ROOT, path) && !under(roots.specsRoot, path)) {
    const rest = path.slice(SKILLS_ROOT.length + 1).split('/')
    return rest.length === 2 && isProjectDocName(rest[0]!) && rest[1] === SKILL_FILE
  }
  // a feature (DOC-1.3): <features root>/<name>.md, flat; and what the features' rules rest on (RUL-1)
  if (under(FEATURES_ROOT, path) && !under(roots.specsRoot, path)) {
    const rest = path.slice(FEATURES_ROOT.length + 1)
    return rest === 'sources.json' || (!rest.includes('/') && rest.endsWith('.md') && isProjectDocName(rest.slice(0, -3)))
  }
  if (under(KNOWLEDGE_EXPORT_ROOT, path) && !under(roots.specsRoot, path)) {
    return path.endsWith('.md') || attachmentIdOfAssetPath(path.split('/').slice(-2).join('/')) !== null
  }
  if (under(roots.specsRoot, path)) {
    const rest = path.slice(roots.specsRoot.length + 1).split('/')
    if (rest.length === 1) return rest[0] === CONTENTS_FILE || rest[0] === INDEX_FILE
    if (!SPEC_NAME_REGEX.test(rest[0]!)) return false
    // <specs root>/<slug>/assets/<id>-<safe name>: an image of the spec's documents (SPC-17)
    if (rest.length === 3 && rest[1] === 'assets') return attachmentIdOfAssetPath(`assets/${rest[2]}`) !== null
    // <specs root>/<slug>/api/<file name>: an API contract of the spec (DSI-1)
    if (rest.length === 3 && rest[1] === 'api') return isContractName(rest[2]!)
    // <specs root>/<slug>/<file>: the spec's Markdown files, its workflow.json and its sources.json
    return rest.length === 2 && (rest[1]!.endsWith('.md') || rest[1] === 'workflow.json' || rest[1] === 'sources.json')
  }
  if (under(roots.steeringRoot, path)) return path.endsWith('.md')
  return false
}

/** Throws 422 `path_not_allowed` naming `path` when an export may not write it. */
export function assertExportPath(path: string, roots: ExportRoots): void {
  if (!exportPathAllowed(path, roots)) {
    throw new ApiError('path_not_allowed', `An export cannot write ${JSON.stringify(path.slice(0, REPO_SYNC_LIMITS.pathChars))}.`, { details: { path: path.slice(0, REPO_SYNC_LIMITS.pathChars), reason: unsafePathReason(path) ?? 'is outside the spec, steering, skill, feature and knowledge folders' } })
  }
}
