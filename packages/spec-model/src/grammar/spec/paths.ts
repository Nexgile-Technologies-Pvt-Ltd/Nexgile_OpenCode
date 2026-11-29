/**
 * Where specs live and which of their files the agent may write.
 *
 * This module imports nothing, so `mode.ts` (Spec mode's edit regex) and the
 * protection carve-out can use it without an import cycle through `batch.ts`.
 */

/** A spec's folder name, without anchors. Lower-case only, so a case-insensitive file system cannot hold two specs that differ by case. */
export const SPEC_NAME_PATTERN = "[a-z0-9][a-z0-9-]{0,63}"

/** A whole spec name: `cart`, `login-500`. */
export const SPEC_NAME_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/

/** The folder that holds the specs this extension writes, relative to a workspace folder. */
export const SPEC_ROOT = ".nexgile/specs"

/** Kiro's spec folder: listed, readable and lintable, never written. */
export const KIRO_SPEC_ROOT = ".kiro/specs"

/** The phase documents of a spec, in the order a reader meets them. */
export const SPEC_DOC_FILES = ["requirements.md", "bugfix.md", "design.md", "tasks.md"] as const

export type SpecDocFileName = (typeof SPEC_DOC_FILES)[number]

/** The host-written metadata file. Never an agent's to write: it stays write-protected. */
export const SPEC_META_FILE = "spec.json"

/**
 * Spec mode's edit `fileRegex`: exactly the four phase documents of one spec.
 * It is tested against the workspace-relative path with `.` and `..` segments
 * already collapsed (`validateToolUse.ts`), and accepts either separator.
 */
export const SPEC_DOC_FILE_REGEX =
	"^\\.nexgile[\\\\/]specs[\\\\/][a-z0-9][a-z0-9-]{0,63}[\\\\/](?:requirements|bugfix|design|tasks)\\.md$"

/**
 * The only paths under `.nexgile/` that are not write-protected: the four phase
 * documents of one spec, as a normalized POSIX path relative to the workspace.
 * Case-sensitive on purpose, so `.Nexgile/Specs/…` stays protected everywhere.
 */
export const SPEC_PROTECTION_CARVE_OUT =
	/^\.nexgile\/specs\/[a-z0-9][a-z0-9-]{0,63}\/(?:requirements|bugfix|design|tasks)\.md$/

/** The workspace-relative folder of a spec, POSIX separators. */
export function specFolder(name: string, store: "nexgile" | "kiro" = "nexgile"): string {
	return `${store === "kiro" ? KIRO_SPEC_ROOT : SPEC_ROOT}/${name}`
}
