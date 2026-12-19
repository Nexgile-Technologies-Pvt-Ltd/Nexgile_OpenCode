/**
 * Mention Parsing Utilities
 *
 * Pure string-parsing functions for [bracket] mentions in chat messages.
 * No renderer/browser dependencies — safe to use in any context.
 *
 * Mention types:
 * - Skills:  [skill:slug] or [skill:workspaceId:slug]
 * - Sources: [source:slug]
 * - Files:   [file:path]
 * - Folders: [folder:path]
 * - Specs:   [spec:name]   (`#spec` context provider; resolved by specs/mentions.ts)
 * - Steering: [steering:name], [steering:*] (`#steering` context provider; steering/inclusion.ts)
 */

// Simple path join that works in both Node and browser contexts.
// Cannot use node:path here — this module is imported by the Vite renderer.
function joinPath(base: string, relative: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  // Mentions are written with `/`: a Windows folder gets its own separator all through
  const rest = sep === '\\' ? relative.replace(/\//g, '\\') : relative
  return base.endsWith(sep) ? base + rest : base + sep + rest
}

/** A mention path that is not under the working folder: `/x`, `~/x`, and on Windows `C:\x`, `C:/x`, `\\server\x`. */
function isOwnPath(path: string): boolean {
  return path.startsWith('/') || path.startsWith('~') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
}

// ============================================================================
// Constants
// ============================================================================

// Workspace ID character class for regex: word chars, spaces (NOT newlines), hyphens, dots
// Using literal space instead of \s to avoid matching newlines which would break parsing
export const WS_ID_CHARS = '[\\w .-]'

/** A `[skill:…]` mention: group 1 is everything after `skill:` (workspace id, scope, slug) */
const SKILL_MENTION_SOURCE = `\\[skill:((?:${WS_ID_CHARS}+:){0,2}[\\w-]+)\\]`

/**
 * The skill slug a mention names: `scope:name` when that is a known skill (a subfolder's,
 * SKL-06), otherwise the last part (after an optional workspace id).
 */
export function skillSlugOfMention(inner: string, isSkill: (slug: string) => boolean): string {
  const parts = inner.split(':')
  const last = parts[parts.length - 1]!
  if (parts.length >= 2) {
    const nested = `${parts[parts.length - 2]}:${last}`
    if (isSkill(nested)) return nested
  }
  return last
}

/**
 * Spec mention: `[spec:<name>]`, where name is a `.nexgile/specs/` folder name.
 * Group 1 is the name. Use with a `g` flag copy: `new RegExp(SPEC_MENTION_PATTERN.source, 'g')`.
 */
export const SPEC_MENTION_PATTERN = /\[spec:([\w.-]+)\]/

/**
 * Steering mention: `[steering:<name>]` (a steering file, see steering/inclusion.ts),
 * or `[steering:*]` for the list of all steering files. Group 1 is the name.
 */
export const STEERING_MENTION_PATTERN = /\[steering:([\w.-]+|\*)\]/

// ============================================================================
// Types
// ============================================================================

export interface ParsedMentions {
  /** Skill slugs mentioned via [skill:slug] */
  skills: string[]
  /** Invalid skill slugs mentioned but not found in availableSkillSlugs */
  invalidSkills: string[]
  /** Source slugs mentioned via [source:slug] */
  sources: string[]
  /** File paths mentioned via [file:path] */
  files: string[]
  /** Folder paths mentioned via [folder:path] */
  folders: string[]
  /** Spec names mentioned via [spec:name] */
  specs: string[]
  /** Steering names mentioned via [steering:name] (`*` = all steering files) */
  steering: string[]
}

// ============================================================================
// Parsing Functions
// ============================================================================

/**
 * Parse all mentions from message text
 *
 * @param text - The message text to parse
 * @param availableSkillSlugs - Valid skill slugs to match against
 * @param availableSourceSlugs - Valid source slugs to match against
 * @returns Parsed mentions by type
 *
 * @example
 * parseMentions('[skill:commit] [source:linear]', ['commit'], ['linear'])
 * // Returns: { skills: ['commit'], sources: ['linear'] }
 */
export function parseMentions(
  text: string,
  availableSkillSlugs: string[],
  availableSourceSlugs: string[]
): ParsedMentions {
  const result: ParsedMentions = {
    skills: [],
    invalidSkills: [],
    sources: [],
    files: [],
    folders: [],
    specs: [],
    steering: [],
  }

  // Match source mentions: [source:slug]
  const sourcePattern = /\[source:([\w-]+)\]/g
  let match: RegExpExecArray | null
  while ((match = sourcePattern.exec(text)) !== null) {
    const slug = match[1]!
    if (availableSourceSlugs.includes(slug) && !result.sources.includes(slug)) {
      result.sources.push(slug)
    }
  }

  // Match skill mentions: [skill:slug], [skill:workspaceId:slug], and a subfolder's
  // skill (SKL-06), whose slug is `scope:name`: [skill:scope:name] or [skill:workspaceId:scope:name]
  // Workspace IDs can contain spaces, hyphens, underscores, and dots
  const skillPattern = new RegExp(SKILL_MENTION_SOURCE, 'g')
  while ((match = skillPattern.exec(text)) !== null) {
    const slug = skillSlugOfMention(match[1]!, candidate => availableSkillSlugs.includes(candidate))
    if (availableSkillSlugs.includes(slug)) {
      if (!result.skills.includes(slug)) {
        result.skills.push(slug)
      }
    } else {
      if (!result.invalidSkills.includes(slug)) {
        result.invalidSkills.push(slug)
      }
    }
  }

  // Match file mentions: [file:path] (path can contain any chars except ])
  const filePattern = /\[file:([^\]]+)\]/g
  while ((match = filePattern.exec(text)) !== null) {
    const filePath = match[1]!
    if (!result.files.includes(filePath)) {
      result.files.push(filePath)
    }
  }

  // Match folder mentions: [folder:path]
  const folderPattern = /\[folder:([^\]]+)\]/g
  while ((match = folderPattern.exec(text)) !== null) {
    const folderPath = match[1]!
    if (!result.folders.includes(folderPath)) {
      result.folders.push(folderPath)
    }
  }

  // Match spec mentions: [spec:name]
  const specPattern = new RegExp(SPEC_MENTION_PATTERN.source, 'g')
  while ((match = specPattern.exec(text)) !== null) {
    const name = match[1]!
    if (!result.specs.includes(name)) {
      result.specs.push(name)
    }
  }

  // Match steering mentions: [steering:name] / [steering:*]
  const steeringPattern = new RegExp(STEERING_MENTION_PATTERN.source, 'g')
  while ((match = steeringPattern.exec(text)) !== null) {
    const name = match[1]!
    if (!result.steering.includes(name)) {
      result.steering.push(name)
    }
  }

  return result
}

/**
 * Strip all mentions from text, replacing skill/source mentions with their slug.
 *
 * @param text - The message text with mentions
 * @returns Text with skill/source mentions replaced by their slug
 *
 * @deprecated Prefer resolveSkillMentions + resolveSourceMentions for richer output.
 */
export function stripAllMentions(text: string): string {
  return text
    // Replace [source:slug] with just the slug
    .replace(/\[source:([\w-]+)\]/g, '$1')
    // Replace [skill:slug] or [skill:workspaceId:slug] with just the slug
    .replace(new RegExp(`\\[skill:(?:${WS_ID_CHARS}+:)?([\\w-]+)\\]`, 'g'), '$1')
    // Note: [file:...] and [folder:...] are NOT stripped — they are content
    // that gets resolved to absolute paths by resolveFileMentions().
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Resolve skill mentions to semantic markers with display names.
 *
 * [skill:datadog-api]           → [Mentioned skill: Datadog API (slug: datadog-api)]
 * [skill:My Workspace:commit]   → [Mentioned skill: Git Commit (slug: commit)]
 *
 * Skills not found in the map fall back to the slug as display name.
 *
 * @param text - The message text with skill mentions
 * @param skillNames - Map of slug → display name (from loaded skill metadata)
 */
export function resolveSkillMentions(
  text: string,
  skillNames: Map<string, string>
): string {
  return text.replace(
    new RegExp(SKILL_MENTION_SOURCE, 'g'),
    (_match, inner: string) => {
      const slug = skillSlugOfMention(inner, candidate => skillNames.has(candidate))
      const name = skillNames.get(slug) || slug
      return `[Mentioned skill: ${name} (slug: ${slug})]`
    }
  )
}

/**
 * Resolve source mentions to semantic markers.
 *
 * [source:github] → [Mentioned source: github]
 *
 * @param text - The message text with source mentions
 */
export function resolveSourceMentions(text: string): string {
  return text.replace(
    /\[source:([\w-]+)\]/g,
    (_match, slug: string) => `[Mentioned source: ${slug}]`
  )
}

/**
 * Resolve file and folder mentions to semantic markers with absolute paths.
 *
 * [file:src/index.ts]       → [Mentioned file: index.ts (at /Users/me/project/src/index.ts)]
 * [folder:src/components]   → [Mentioned folder: components (at /Users/me/project/src/components)]
 * [file:/tmp/test.txt]      → [Mentioned file: test.txt (at /tmp/test.txt)]
 *
 * The semantic wrapper signals to the agent that the user explicitly referenced
 * this file/folder and it should be proactively read. This matches the
 * [Attached file: ...] pattern used by drag-and-drop attachments.
 *
 * Leaves other mention types ([skill:...], [source:...]) untouched, and so the steering references
 * `#[[file:path]]` and `#[[folder:path]]` (E6-3): they are links in a document's text (a design's code links,
 * a skill's examples of them, BRN-1.3), not files the person mentioned, and a model shown them rewritten
 * writes its own links in the rewritten form.
 */
export function resolveFileMentions(
  text: string,
  workingDirectory: string,
  options: {
    /**
     * Agent ignore files (E6-4): the ignore file excluding a mentioned path, or null.
     * An excluded file or folder is named without its path and marked as excluded,
     * so the model does not read it.
     */
    excludedBy?: (resolvedPath: string, isFolder: boolean) => string | null
  } = {},
): string {
  const mark = (kind: 'file' | 'folder', name: string, resolved: string): string => {
    const excludedBy = options.excludedBy?.(resolved, kind === 'folder') ?? null
    const label = kind === 'file' ? 'Mentioned file' : 'Mentioned folder'
    return excludedBy
      ? `[${label}: ${name} (excluded by ${excludedBy}; do not read or search it)]`
      : `[${label}: ${name} (at ${resolved})]`
  }
  return text
    .replace(/(?<!#\[)\[file:([^\]]+)\]/g, (_match, filePath: string) => {
      const resolved = isOwnPath(filePath) ? filePath : joinPath(workingDirectory, filePath)
      const name = filePath.split(/[\\/]/).pop() || filePath
      return mark('file', name, resolved)
    })
    .replace(/(?<!#\[)\[folder:([^\]]+)\]/g, (_match, folderPath: string) => {
      const resolved = isOwnPath(folderPath) ? folderPath : joinPath(workingDirectory, folderPath)
      const name = folderPath.split(/[\\/]/).pop() || folderPath
      return mark('folder', name, resolved)
    })
}
