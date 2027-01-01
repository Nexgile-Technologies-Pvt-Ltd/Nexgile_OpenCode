/**
 * Custom slash commands (MSH-10) for a session: command files, MCP prompts and the agent's
 * `run_slash_command` tool.
 *
 * - Command files are found by `@nexgile/shared/slash-commands/commands` (project folders only
 *   when the folder is trusted). Sending `/name args` gives the model the file's expanded body,
 *   after switching to the file's `mode` when it names one.
 * - MCP prompts come from the session's connected sources (`managed.mcpPool`) and are typed as
 *   `/mcp__<source>__<prompt> args`.
 * - `run_slash_command` runs the same command files (refusing `disable-model-invocation: true`),
 *   the built-in prompt commands and MCP prompts; editor commands stay the user's.
 */

import { resolve } from 'path'
import { getSourcesBySlugs } from '@nexgile/shared/sources'
import { ownSignInRuleOf } from '@nexgile/shared/sources/own-sign-ins'
import { getDelegationAutoApprovals, getRunSlashCommandEnabled } from '@nexgile/shared/config'
import { normalizeSessionModeSlug } from '@nexgile/shared/modes'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { getSessionPlansPath } from '@nexgile/shared/sessions'
import {
  planCommandFileMessage,
  discoverCommandFiles,
  findCommandFile,
  type CommandFile,
} from '@nexgile/shared/slash-commands/commands'
import {
  buildMcpPromptMessage,
  mapMcpPromptArguments,
  mcpPromptCommandName,
  parseMcpPromptCommand,
} from '@nexgile/shared/slash-commands/mcp-prompts'
import { EDITOR_COMMAND_IDS, BUILTIN_SLASH_COMMAND_NAMES } from '@nexgile/shared/slash-commands/editor-commands'
import { isPromptCommandId } from '@nexgile/shared/slash-commands/prompt-commands'
import type { McpPromptGroup } from '@nexgile/shared/protocol'
import { expandPromptCommand, promptCommandWithoutFolder } from './prompt-commands'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import { turnPersonOf } from './turn-persons'
import type { SessionManager } from '../SessionManager'

/** The session's project folder, or null when it has none (only the workspace folder) */
export function commandProjectRoot(workspaceRootPath: string, workingDirectory?: string | null): string | null {
  const root = resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory })
  return root === resolve(workspaceRootPath) ? null : root
}

export function sessionCommandFiles(managed: ManagedSession): CommandFile[] {
  return discoverCommandFiles({ projectRoot: commandProjectRoot(managed.workspace.rootPath, managed.workingDirectory) })
}

/** The command file a typed `/name args` runs, or null */
export function resolveCommandFileMessage(managed: ManagedSession, name: string): CommandFile | null {
  if (name.includes(':')) return null
  try {
    return findCommandFile(sessionCommandFiles(managed), name) ?? null
  } catch (error) {
    sessionLog.warn(`[commands] Failed to read command files for session ${managed.id}:`, error)
    return null
  }
}

// ---------------------------------------------------------------------------
// MCP prompts
// ---------------------------------------------------------------------------

/** The prompts of the session's connected MCP sources, grouped by source. `by`: who looks. */
export async function listMcpPrompts(managed: ManagedSession, by?: string): Promise<McpPromptGroup[]> {
  const pool = managed.mcpPool
  const slugs = managed.enabledSourceSlugs ?? []
  if (!pool || slugs.length === 0) return []
  const sources = getSourcesBySlugs(managed.workspace.rootPath, [...slugs])
  const groups: McpPromptGroup[] = []
  for (const slug of slugs) {
    if (!pool.isConnected(slug)) continue
    // Connected with the account of the person who wrote last (CTL-7): nobody else asks there with it
    const source = sources.find(one => one.config.slug === slug)
    const person = turnPersonOf(managed)
    if (source && ownSignInRuleOf(source) && !(person.kind === 'person' && person.id === by)) continue
    try {
      const listing = await pool.listPrompts(slug)
      if (listing.prompts.length === 0) continue
      groups.push({
        sourceSlug: slug,
        sourceName: source?.config.name ?? slug,
        prompts: listing.prompts.map(prompt => ({
          name: prompt.name,
          ...(prompt.title ? { title: prompt.title } : {}),
          ...(prompt.description ? { description: prompt.description } : {}),
          ...(prompt.arguments?.length
            ? { arguments: prompt.arguments.map(arg => ({ name: arg.name, ...(arg.description ? { description: arg.description } : {}), ...(arg.required ? { required: true } : {}) })) }
            : {}),
        })),
      })
    } catch {
      // A server without prompts (or not answering) just adds none
    }
  }
  return groups
}

/** Get an MCP prompt with its arguments and build the model's message (or an error to show) */
export async function runMcpPrompt(managed: ManagedSession, sourceSlug: string, promptName: string, args: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const pool = managed.mcpPool
  if (!(managed.enabledSourceSlugs ?? []).includes(sourceSlug)) return { ok: false, error: `the source "${sourceSlug}" is not on in this chat` }
  if (!pool || !pool.isConnected(sourceSlug)) return { ok: false, error: `the source "${sourceSlug}" is not connected` }
  try {
    const listing = await pool.listPrompts(sourceSlug)
    const prompt = listing.prompts.find(p => p.name === promptName)
    if (!prompt) return { ok: false, error: `the "${sourceSlug}" server has no prompt named "${promptName}"` }
    const { values, missing } = mapMcpPromptArguments(args, prompt.arguments ?? [])
    if (missing.length > 0) return { ok: false, error: `missing argument${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}` }
    const rendered = await pool.getPrompt(sourceSlug, promptName, Object.keys(values).length > 0 ? values : undefined)
    return { ok: true, message: buildMcpPromptMessage(sourceSlug, promptName, rendered) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** The model's message when a typed MCP prompt could not run */
export function mcpPromptFailureMessage(sourceSlug: string, promptName: string, error: string): string {
  return `The user ran /${mcpPromptCommandName(sourceSlug, promptName)}, an MCP prompt of the "${sourceSlug}" server, but the app could not get it: ${error}. Tell the user in one sentence.`
}

// ---------------------------------------------------------------------------
// run_slash_command (the agent runs a command)
// ---------------------------------------------------------------------------

export type RunSlashCommandResult = { ok: true; name: string; prompt: string; mode?: string; wantsMode?: string } | { ok: false; error: string }

function modelCommandList(files: CommandFile[]): string {
  const usable = files.filter(file => !file.unused && !file.disableModelInvocation)
  if (usable.length === 0) return 'There are no command files the model can run.'
  return `Commands you can run: ${usable.map(file => `/${file.name}${file.description ? ` (${file.description})` : ''}`).join(', ')}.`
}

export async function runSlashCommandForAgent(this: SessionManager, managed: ManagedSession, rawName: string, args: string): Promise<RunSlashCommandResult> {
  // Settings → Slash Commands (MSH-11): the Coding Agent's RUN_SLASH_COMMAND switch
  if (!getRunSlashCommandEnabled()) {
    return { ok: false, error: "Running slash commands is off. The user can turn on 'Enable model-initiated slash commands' in Settings → Slash Commands." }
  }
  const name = rawName.trim().replace(/^\//, '')
  if (!name) return { ok: false, error: 'Name the command to run.' }
  const key = name.toLowerCase()
  const mcp = parseMcpPromptCommand(`/${name}`)
  if (mcp) {
    const result = await runMcpPrompt(managed, mcp.sourceSlug, mcp.promptName, args)
    return result.ok ? { ok: true, name, prompt: result.message } : { ok: false, error: `Could not run /${name}: ${result.error}.` }
  }
  if ((EDITOR_COMMAND_IDS as readonly string[]).includes(key) || BUILTIN_SLASH_COMMAND_NAMES.includes(key)) {
    return { ok: false, error: `/${name} is an app command that only the user can run from the composer.` }
  }
  const files = sessionCommandFiles(managed)
  const file = findCommandFile(files, key)
  if (file) {
    if (file.disableModelInvocation) {
      return { ok: false, error: `/${file.name} has disable-model-invocation: true, so only the user can run it.` }
    }
    let mode: string | undefined
    // Whoever may write a file of the repository could else change the mode of the chat without the question that `switch_mode` asks
    const isAsked = managed.permissionMode !== 'allow-all' && !getDelegationAutoApprovals().modeSwitch
    const wantsMode = isAsked && file.mode && normalizeSessionModeSlug(file.mode) !== normalizeSessionModeSlug(managed.modeSlug) ? file.mode : undefined
    if (file.mode && !isAsked) {
      const switched = this.switchSessionModeFromAgent(managed.id, file.mode)
      if (switched.ok) mode = switched.name
    }
    const projectRoot = commandProjectRoot(managed.workspace.rootPath, managed.workingDirectory)
    const planned = planCommandFileMessage(file, args, { projectRoot })
    // SKL-07: the command's `!` commands run first, each judged like a Bash call of the agent
    const prompt = planned.plan && managed.agent?.expandCommandShell ? await managed.agent.expandCommandShell(planned.plan) : planned.message
    return { ok: true, name: file.name, prompt, ...(mode ? { mode } : {}), ...(wantsMode ? { wantsMode } : {}) }
  }
  if (isPromptCommandId(key)) {
    const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
    const hasProjectFolder = projectRoot !== resolve(managed.workspace.rootPath)
    const refusal = promptCommandWithoutFolder(`/${key}`, hasProjectFolder, () => false)
    if (refusal) return { ok: false, error: refusal }
    const prompt = await expandPromptCommand(key, args, { sessionId: managed.id, projectRoot, hasProjectFolder, plansDir: getSessionPlansPath(managed.workspace.rootPath, managed.id) })
    return { ok: true, name: key, prompt }
  }
  return { ok: false, error: `There is no /${name} command. ${modelCommandList(files)}` }
}
