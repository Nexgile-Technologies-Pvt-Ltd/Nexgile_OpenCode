/**
 * What the Claude program reads and starts by itself. Left alone it takes the settings of the folder it works in, and with them a repository starts programs
 * with the first message of a chat: the helpers of `.claude/settings.json` (`apiKeyHelper`), the servers of `.mcp.json`, the plugins it turns on. Nobody was
 * asked (the approval of MCP-03 and the trust of a folder are the app's, and the program does not know them), and in the cloud they run beside the program,
 * outside the sandbox of an agent's commands. So the program gets no settings of a repository, and the app gives what of them it stands for:
 *
 * - its instructions (`CLAUDE.md`, `.claude/rules`), when somebody trusts the folder: steering/claude-md.ts;
 * - its sub-agents (`.claude/agents`), when somebody trusts the folder: here;
 * - the servers of `.mcp.json`, each after an approval: mcp-config/project-files.ts;
 * - its hooks, when somebody trusts the folder: hooks-json;
 * - what it forbids (`permissions.deny` and `ask`), from every folder: here. A rule that only takes away harms nobody, and a team counts on it.
 *
 * The person's own settings (`~/.claude`) stay on a person's computer, where they may hold the sign-in. A runner has none: its home is the program's own, and
 * what lies there came from somebody's chat.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentDefinition, Options, Settings } from '@anthropic-ai/claude-agent-sdk'
import matter from '@nexgile/session-tools-core/front-matter'
import type { SdkAutomationCallback } from '../../automations/index.ts'
import { placeOutsideProject } from '../../config/project-boundary.ts'
import { isFolderTrusted } from '../../config/trusted-folders.ts'
import { isSandboxForced } from '../../sandbox/settings.ts'
import { CLAUDE_MD_TURN_MAX_CHARS } from '../../steering/inclusion.ts'
import { readInside } from '../../utils/read-inside.ts'

/**
 * The program puts the text of a file that a message names with an `@` into the message by itself. No hook sees it, so neither the rules of the chat and of an
 * organisation nor the closed folders of a runner (core/cloud-path-guard.ts) hold, no secret is masked, and the words may be a stranger's: a comment, a ticket,
 * a reader of a shared chat. With this the agent gets the path, and its file tools are asked. What the app's own menu names (`[file:…]`) goes that way already.
 */
export const DISABLE_FILE_MENTIONS_ENV = 'CLAUDE_CODE_DISABLE_FILE_MENTIONS'
const MOST_BYTES = 1024 * 1024
const MOST_AGENTS = 100

/** What a repository forbids, as rules of the program's own form. */
export function rulesOfRepository(folder: string): Pick<NonNullable<Settings['permissions']>, 'deny' | 'ask'> {
  const isOutside = placeOutsideProject(folder)
  const rules = { deny: new Set<string>(), ask: new Set<string>() }
  for (const name of ['settings.json', 'settings.local.json']) {
    let permissions: unknown
    try {
      permissions = JSON.parse(readInside(join(folder, '.claude', name), isOutside, MOST_BYTES) ?? '{}').permissions
    } catch {
      continue // the program does not read such a file either
    }
    for (const kind of ['deny', 'ask'] as const) {
      const list = (permissions as Record<string, unknown> | undefined)?.[kind]
      // In the settings of a repository `/` is its own folder; in those that the app gives it is another
      for (const rule of Array.isArray(list) ? list : []) if (typeof rule === 'string') rules[kind].add(rule.replace(/^(\w+\()\/(?!\/)/, '$1./'))
    }
  }
  return { ...(rules.deny.size ? { deny: [...rules.deny] } : {}), ...(rules.ask.size ? { ask: [...rules.ask] } : {}) }
}

const namesOf = (value: unknown): string[] | undefined => {
  const names = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).map((name) => String(name).trim()).filter(Boolean)
  return names.length ? names : undefined
}

/**
 * The sub-agents of a repository that somebody trusts (`.claude/agents/*.md`): what they are for and what they may use. Not the servers and hooks that such a
 * file may bring, nor a mode without questions.
 */
export function agentsOfRepository(folder: string): Record<string, AgentDefinition> {
  if (!isFolderTrusted(folder)) return {}
  const isOutside = placeOutsideProject(folder)
  const agents: Record<string, AgentDefinition> = {}
  const home = join(folder, '.claude', 'agents')
  let entries: string[] = []
  try {
    entries = readdirSync(home).filter((entry) => entry.endsWith('.md')).sort()
  } catch {
    return {}
  }
  for (const entry of entries.slice(0, MOST_AGENTS)) {
    try {
      const { data, content } = matter(readInside(join(home, entry), isOutside, MOST_BYTES) ?? '')
      if (typeof data.name !== 'string' || typeof data.description !== 'string' || !content.trim()) continue
      const [tools, disallowedTools] = [namesOf(data.tools), namesOf(data.disallowedTools)]
      agents[data.name] = {
        description: data.description,
        prompt: content.trim(),
        ...(tools ? { tools } : {}),
        ...(disallowedTools ? { disallowedTools } : {}),
        ...(typeof data.model === 'string' ? { model: data.model } : {}),
      }
    } catch {
      // no head that can be read: the program does not take such a file either
    }
  }
  return agents
}

/** Of what one hook says the program keeps 10,000 characters and writes the rest into a file. So long instructions come in parts, each from a hook of its own. */
const PART = 9_000
const PARTS = Math.ceil((CLAUDE_MD_TURN_MAX_CHARS * 1.1) / PART)

/** The hooks that give a sub-agent the project's instructions, as the program gave its CLAUDE.md to all but the two that only look for something. */
export function instructionsForSubAgents(read: () => string | null): SdkAutomationCallback[] {
  const begun = new Map<string, { parts: string[]; asked: number }>()
  return Array.from({ length: PARTS }, (_, index): SdkAutomationCallback => async (input) => {
    const { agent_id: id = '', agent_type: type = '' } = input as { agent_id?: string; agent_type?: string }
    if (['Explore', 'Plan'].includes(type)) return { continue: true }
    const { parts, asked } = begun.get(id) ?? { parts: inParts(read() ?? ''), asked: 0 }
    if (asked + 1 < PARTS) begun.set(id, { parts, asked: asked + 1 })
    else begun.delete(id)
    const part = parts[index]
    if (!part) return { continue: true }
    const head = parts.length > 1 ? `Part ${index + 1} of ${parts.length} of the project's instructions:\n` : ''
    return { continue: true, hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: head + part } }
  })
}

/** At the ends of lines, where there are any. */
function inParts(text: string): string[] {
  const parts: string[] = []
  for (let rest = text; rest; ) {
    const end = rest.length <= PART ? rest.length : rest.lastIndexOf('\n', PART) + 1 || PART
    parts.push(rest.slice(0, end))
    rest = rest.slice(end)
  }
  return parts
}

/** What every query of the program gets. `settings` are the strongest the program knows but a company's own: a person's file does not turn them back. */
export function withoutOwnFiles(folder?: string): Pick<Options, 'settingSources' | 'strictMcpConfig'> & { settings: Settings } {
  const forced = isSandboxForced()
  const rules = folder ? rulesOfRepository(folder) : {}
  return {
    settingSources: forced ? [] : ['user'],
    ...(forced ? { strictMcpConfig: true } : {}),
    // Whether a commit names who helped with it is a setting of the app (`getCoAuthorPreference`), and the system prompt says it. The program says it once more,
    // for itself, and puts a line about itself under each pull request
    settings: { env: { [DISABLE_FILE_MENTIONS_ENV]: '1' }, attribution: { commit: '', pr: '' }, ...(Object.keys(rules).length ? { permissions: rules } : {}) },
  }
}

/** What the live query knows of it: rules and sub-agents are fixed when the program starts, so one that somebody adds starts a new program. */
export const persistentRulesKey = ({ settings, agents }: Pick<Options, 'settings' | 'agents'>): string =>
  JSON.stringify([(typeof settings === 'object' && settings.permissions) || null, agents ?? null])
