/**
 * Ported verbatim from the Nexgile Coding Agent (src/core/tools/helpers/completionActionPins.ts) for attempt_completion's checks
 * (mode parity gap 3). Only the imports differ; agent messages are the adapter's
 * (`./messages.ts`).
 */
import { execFile } from "child_process"
import * as fs from "../../utils/guarded-fs-promises.ts"
import * as path from "path"
import { promisify } from "util"

import type { NexgileMessage } from "./messages.ts"

const execFileAsync = promisify(execFile)

/**
 * A GitHub Action that a workflow file this task wrote pins to a version no
 * command or tool in the task looked up.
 */
export interface UncheckedActionPin {
	/** owner/repo, for example actions/checkout. */
	action: string
	/** The ref as written: a tag, a branch or a commit. */
	ref: string
	/** The workflow file, as the tool call named it. */
	file: string
	/**
	 * Set when the action WAS looked up, but the lookup listed a stable release
	 * of a higher major than the pin: that release, for example v5.0.0.
	 */
	newer?: string
	/** The pinned version, from the ref or its `# v4.2.2` comment, when `newer` is set. */
	pinned?: string
}

const WORKFLOW_FILE = /(?:^|[\\/])(?:\.github[\\/]workflows[\\/][^\\/]+|action)\.ya?ml$/i

// `uses: owner/repo@ref` or `uses: owner/repo/path@ref`, quoted or not; never `./local` or `docker://`.
// The rest of the line is kept for its version comment (`@<sha> # v4.2.2`).
const USES = /^[ \t]*-?[ \t]*uses:[ \t]*["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[^@\s"']*)?@([^\s"'#]+)([^\n]*)/gm

// A release a lookup printed: `refs/tags/v5.0.0` (git ls-remote) or `"name": "v5.0.0"`
// (gh api). Only stable releases count: no `-rc.1`, `-beta` or other suffix.
const LISTED_RELEASE = /(?:refs\/tags\/|"(?:name|tag_name)"\s*:\s*")v?(\d+)\.(\d+)\.(\d+)(?![\w.-])/g

// The version a pin names: its ref (`v4`, `v4.2.2`) or, for a commit, its comment.
const PINNED_VERSION = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/
const COMMENT_VERSION = /#\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?\b/

/** The tools that write a file, as their rows record them. */
const WRITE_TOOLS = new Set(["newFileCreated", "editedExistingFile", "appliedDiff"])

function pins(content: string): { action: string; ref: string; rest: string }[] {
	return [...content.matchAll(USES)].map(([, action, ref, rest]) => ({
		action: action!,
		ref: ref!,
		rest: rest ?? "",
	}))
}

type Version = [number, number, number]

function newer(a: Version, b: Version): boolean {
	return a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]
}

/** The highest stable release the lookups' output lists, or undefined. */
function highestListed(output: string): Version | undefined {
	let highest: Version | undefined

	for (const [, major, minor, patch] of output.matchAll(LISTED_RELEASE)) {
		const version: Version = [Number(major), Number(minor), Number(patch)]

		if (!highest || newer(version, highest)) {
			highest = version
		}
	}

	return highest
}

/** The major version a pin names, from its ref or the comment after a commit. */
function pinnedVersion(ref: string, rest: string): string | undefined {
	const match = PINNED_VERSION.exec(ref) ?? COMMENT_VERSION.exec(rest)

	return match ? `v${[match[1], match[2], match[3]].filter((part) => part !== undefined).join(".")}` : undefined
}

/** The file as the last commit has it, or undefined (no git, no commit, a new file). */
async function committedVersion(cwd: string, relative: string): Promise<string | undefined> {
	try {
		const { stdout } = await execFileAsync("git", ["show", `HEAD:./${relative.split(path.sep).join("/")}`], {
			cwd,
			timeout: 5000,
			maxBuffer: 2 * 1024 * 1024,
			windowsHide: true,
		})

		return stdout
	} catch {
		return undefined
	}
}

/**
 * The action versions in the workflow files this task wrote that nothing in
 * the task looked up: no command (`git ls-remote …/owner/repo`, `gh api
 * repos/owner/repo/…`) and no tool call (a web fetch, an MCP call) names the
 * action. Live DevOps runs wrote every version from memory, after a rule
 * against it, and one claimed a `git ls-remote` it never ran. A pin that was
 * looked up is listed too when the lookup printed a stable release of a
 * higher major (`newer`): runs listed the tags, then wrote the major they
 * remembered. Only pins the task added are checked: one the last commit
 * already has is the project's, not the model's.
 */
export async function findUncheckedActionPins(
	cwd: string,
	messages: readonly NexgileMessage[],
): Promise<UncheckedActionPin[]> {
	const written = new Set<string>()
	const lookups: string[] = []
	// What each command printed, by the command's index in `lookups`.
	const printed = new Map<number, string>()
	let lastCommand: number | undefined

	for (const message of messages) {
		if (message.type === "say" && message.say === "command_output" && lastCommand !== undefined) {
			// Every output row of the command counts; a later one may be empty.
			printed.set(lastCommand, `${printed.get(lastCommand) ?? ""}\n${message.text ?? ""}`)
			continue
		}

		if (message.type !== "ask" || message.partial || !message.text) {
			continue
		}

		lastCommand = undefined

		if (message.ask === "command" || message.ask === "use_mcp_server") {
			lookups.push(message.text.toLowerCase())
			lastCommand = message.ask === "command" ? lookups.length - 1 : undefined
			continue
		}

		if (message.ask !== "tool") {
			continue
		}

		let tool: { tool?: unknown; path?: unknown } | undefined

		try {
			tool = JSON.parse(message.text)
		} catch {
			continue
		}

		if (typeof tool?.tool === "string" && WRITE_TOOLS.has(tool.tool)) {
			if (typeof tool.path === "string" && WORKFLOW_FILE.test(tool.path)) {
				written.add(tool.path)
			}
		} else {
			lookups.push(message.text.toLowerCase())
		}
	}

	if (!cwd || written.size === 0) {
		return []
	}

	const unchecked: UncheckedActionPin[] = []
	const seen = new Set<string>()

	for (const file of written) {
		const absolute = path.resolve(cwd, file)
		const relative = path.relative(cwd, absolute)

		if (relative.startsWith("..") || path.isAbsolute(relative)) {
			continue
		}

		let content: string

		try {
			content = await fs.readFile(absolute, "utf8")
		} catch {
			continue
		}

		const committed = new Set(
			pins((await committedVersion(cwd, relative)) ?? "").map(({ action, ref }) => `${action}@${ref}`),
		)

		for (const { action, ref, rest } of pins(content)) {
			const key = `${action}@${ref} ${file}`

			if (committed.has(`${action}@${ref}`) || seen.has(key)) {
				continue
			}

			seen.add(key)

			const named = lookups.flatMap((text, index) => (text.includes(action.toLowerCase()) ? [index] : []))

			if (named.length === 0) {
				unchecked.push({ action, ref, file })
				continue
			}

			// Looked up, then pinned to an older major the model remembered: three of
			// four live DevOps runs listed v7 tags and wrote v4.
			const listed = highestListed(named.map((index) => printed.get(index) ?? "").join("\n"))
			const pinned = pinnedVersion(ref, rest)
			const pinnedMajor = pinned ? Number(/^v(\d+)/.exec(pinned)![1]) : undefined

			if (listed && pinned && pinnedMajor !== undefined && pinnedMajor < listed[0]) {
				unchecked.push({ action, ref, file, newer: `v${listed.join(".")}`, pinned })
			}
		}
	}

	return unchecked
}

/** The refusal the model reads. */
export function describeUncheckedActionPins(pinsToCheck: UncheckedActionPin[]): string {
	const unlooked = pinsToCheck.filter((pin) => pin.newer === undefined)
	const older = pinsToCheck.filter((pin) => pin.newer !== undefined)
	const [first] = unlooked
	const lines: string[] = []

	if (unlooked.length > 0) {
		lines.push(
			"Not completed: these actions in the workflow files you wrote are pinned to versions that no command or tool in this task looked up, so they come from memory and may be out of date or not exist:",
			...unlooked.map(({ action, ref, file }) => `- ${action}@${ref} in ${file}`),
			`Look each one up (for example \`git ls-remote --tags --sort=v:refname https://github.com/${first?.action ?? "OWNER/REPO"}\`) and correct the file where the version differs, or name them in your result as not checked.`,
		)
	}

	if (older.length > 0) {
		lines.push(
			unlooked.length > 0
				? "These are pinned to an older major version than the one your own lookup lists:"
				: "Not completed: these actions are pinned to an older major version than the one your own lookup lists:",
			...older.map(
				({ action, ref, file, newer, pinned }) =>
					`- ${action}@${ref} (${pinned}) in ${file}: the lookup lists ${newer}`,
			),
			"Pin the newest stable release the lookup lists, with its commit SHA if you pin by SHA, or say in your result why this project needs the older one.",
		)
	}

	lines.push("Then call attempt_completion again.")

	return lines.join("\n")
}
