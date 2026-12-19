/**
 * The pure parts of the Connect a coding agent page (HND-04 step 4), with no React so the unit tests read them: which
 * client and form the page shows, the MCP address the snippets carry, the "Verified with …" line and "Last connected".
 *
 * The snippets themselves come from `@nexgile/platform-client/connect-snippets`, the one source the guide
 * (`docs/specs/connect-coding-agents.md`) is checked against.
 */
import type { OAuthGrantItem } from '@nexgile/platform-client'
import {
  CODING_CLIENTS,
  CONNECT_SERVER_NAME,
  CONNECT_TEST_PROMPT,
  CONNECT_TOKEN_ENV,
  connectSnippets,
  hasTokenForm,
  mcpUrlProblem,
  type CodingClient,
  type ConnectAuth,
  type ConnectSnippet,
} from '@nexgile/platform-client/connect-snippets'
import { strToU8, zipSync } from 'fflate'
import { workItemSkillFiles } from '@nexgile/spec-model/skills/coding-agent/work-item-skill'
import { SKILL_EXAMPLE_KEY, WORK_ITEM_SKILL_FOLDER, WORK_ITEM_SKILL_ZIP, type SkillInstall } from '@nexgile/platform-client/connect-snippets'
import { formatDate } from '../../format'

/** The client a new visit shows: the first required one. */
export const DEFAULT_CLIENT: CodingClient = CODING_CLIENTS[0]

export function isCodingClient(value: unknown): value is CodingClient {
  return typeof value === 'string' && (CODING_CLIENTS as readonly string[]).includes(value)
}

/**
 * The MCP address the snippets carry: the `resource` HND-06's protected resource document names (the platform's own
 * `PLATFORM_PUBLIC_URL/mcp`, which every token must be for), else this page's origin with `/mcp` (the web app and
 * platform-api share it; the development server proxies `/mcp`).
 */
export function mcpUrlOf(resource: string | null | undefined, origin: string): string {
  if (resource && mcpUrlProblem(resource) === null) return resource
  return `${origin.replace(/\/+$/, '')}/mcp`
}

/** The form the page shows: the token form only when the person asked for it and the client has one. */
export function formOf(client: CodingClient, wantsToken: boolean): ConnectAuth {
  return wantsToken && hasTokenForm(client) ? 'token' : 'oauth'
}

/** Every client in picker order (required first), each with the snippet of `auth` (the OAuth one where it has no token form). */
export function snippetsFor(mcpUrl: string, today: string): { oauth: ConnectSnippet[]; token: ConnectSnippet[] } {
  return { oauth: connectSnippets({ mcpUrl, auth: 'oauth', today }), token: connectSnippets({ mcpUrl, auth: 'token', today }) }
}

/** The values each step's text takes (`{{path}}`, `{{env}}`, `{{prompt}}`, `{{name}}`). */
export function stepValues(snippet: Pick<ConnectSnippet, 'placement' | 'tokenEnv'>): Record<string, string> {
  return { path: snippet.placement.path ?? '', env: snippet.tokenEnv ?? CONNECT_TOKEN_ENV, prompt: CONNECT_TEST_PROMPT, name: CONNECT_SERVER_NAME }
}

/**
 * The line under the snippet: "Verified with <client> <version> on <date> (<os>)" for a passing row of the last 90 days.
 * The row's date is a calendar day, so it is shown in UTC, where it does not move a day in any time zone.
 */
export function verifiedLine(snippet: Pick<ConnectSnippet, 'displayName' | 'verified'>, locale?: string): { key: string; values?: Record<string, string> } {
  if (!snippet.verified) return { key: 'specs.connectAgent.notVerified' }
  const date = formatDate(snippet.verified.date, { locale, timeZone: 'UTC' })
  return { key: 'specs.connectAgent.verified', values: { client: snippet.displayName, version: snippet.verified.version, date, os: snippet.verified.os } }
}

/**
 * Words a client's registration names it by, lower case (HND-06 shows the name a client registers with). Best
 * guesses from each client's name until its verification row records the name it registered with.
 */
export const CLIENT_NAME_WORDS: Readonly<Record<CodingClient, readonly string[]>> = {
  'claude-code': ['claude code'],
  cursor: ['cursor'],
  'vscode-copilot': ['visual studio code', 'vs code', 'vscode', 'copilot'],
  'codex-cli': ['codex'],
  windsurf: ['windsurf', 'cascade'],
  kiro: ['kiro'],
  'gemini-cli': ['gemini'],
  zed: ['zed'],
  jetbrains: ['jetbrains', 'ai assistant'],
  cline: ['cline'],
}

/** The person's grant to `client` used last (by the words of its name), or null when none matches. */
export function lastConnectedGrant(grants: readonly OAuthGrantItem[], client: CodingClient): OAuthGrantItem | null {
  const words = CLIENT_NAME_WORDS[client]
  const matching = grants.filter((g) => {
    const name = g.client.name.toLowerCase()
    return words.some((word) => new RegExp(`(^|[^a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(name))
  })
  const used = (g: OAuthGrantItem) => Date.parse(g.lastUsedAt ?? g.createdAt)
  return matching.sort((a, b) => used(b) - used(a))[0] ?? null
}

/** The zip's entries' time, fixed so two downloads are the same bytes (fflate's mtime; zip times are local, 1980 or later). */
const SKILL_ZIP_TIME = new Date(2026, 11, 19, 12, 0, 0)

/**
 * CAG-2: the `nexgile-work-item` skill as the zip the page offers: the folder `nexgile-work-item/` with SKILL.md and
 * its reference files, from the module platform-api seeds the Skills Library from, so both are the same files.
 */
export function workItemSkillZip(): Uint8Array {
  const tree: Record<string, Uint8Array> = {}
  for (const file of workItemSkillFiles()) tree[`${WORK_ITEM_SKILL_FOLDER}/${file.path}`] = strToU8(file.text)
  return zipSync(tree, { level: 6, mtime: SKILL_ZIP_TIME })
}

/** How many reference files the skill has besides SKILL.md (the download's line says so). */
export function skillReferenceCount(): number {
  return workItemSkillFiles().filter((f) => f.path !== 'SKILL.md').length
}

/** The values each skill step's text takes (`{{zip}}`, `{{folder}}`, `{{dir}}`, `{{personal}}`, `{{name}}`, `{{invoke}}`, `{{key}}`). */
export function skillStepValues(install: Pick<SkillInstall, 'projectDir' | 'personalDir' | 'invoke'>): Record<string, string> {
  return {
    zip: WORK_ITEM_SKILL_ZIP,
    folder: WORK_ITEM_SKILL_FOLDER,
    dir: install.projectDir,
    personal: install.personalDir ?? '',
    name: CONNECT_SERVER_NAME,
    invoke: install.invoke ?? '',
    key: SKILL_EXAMPLE_KEY,
  }
}
