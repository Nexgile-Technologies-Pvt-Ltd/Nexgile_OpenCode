/**
 * CTL-6: what the sets of rules of a chat say about one call of a tool, at the one place through which every agent's calls go
 * (`runPreToolUseChecks`; docs/cloud/rule-sets.md). Without rules nothing is asked and nothing is refused.
 *
 * - `sources`: a tool of a source that the rules do not name is not called, also when the source was there before the rules came.
 * - `network`: no page is fetched from a host that the rules do not name, and there is no web search, whose answers come from everywhere. What commands and
 *   the browser reach, their own proxies decide (`hostAllowedByRules`).
 * - `mergeWhenReady: false`: nothing that merges a change or puts it on the main branch at the Git server runs.
 * - `approvals`: a person says yes each time, in every permission mode, whatever was allowed for the session, by a rule of `permissions.json` or for the thread.
 *   Where nobody can answer it is refused.
 *
 * The highest mode, the models and the list of MCP servers hold through the managed settings (`withRules`), the skills through the session's skill check.
 * Like the checks of a person's rights it reads a command to know what it does. What a script does that a command starts is held by the network list and by
 * the workspace's access at the Git server.
 */
import type { RefusedByRules, RuleApproval } from '@nexgile/platform-client'
import { matchesGlob, mcpServerEntryMatches, type McpServerIdentity } from '../../managed-settings/match.ts'
import { isProductMcpServer } from '../../managed-settings/own-servers.ts'
import { forChat, hostAllowedByRules, rulesOfSession, saidBySets } from '../../rule-sets/in-force.ts'
import { noteRefusedWork } from '../../rule-sets/refused-work.ts'
import { apiCallOf, apiSourceOf, plainAddress, readsByMethod, withoutPercentSigns, withPlainAddresses } from '../../sources/api-call.ts'
import { mcpSourceIdentity } from '../../sources/managed-mcp.ts'
import type { FolderSourceConfig } from '../../sources/types.ts'
import { isBrowserToolNameOrAlias } from '../browser-tool-names.ts'
import { isPluginOutOfChat } from '../../plugins/roots.ts'
import { isOfOwnPlugin } from '../claude-agent/own-plugins.ts'
import { READ_ONLY_COMMANDS } from './always-ask.ts'
import { merges, toolWritesCommits, writesCommits } from './person-rights.ts'
import { collectShellCommands, commandBaseName, isOpenWord, unwrapCommand, withoutQuotes } from './shell-commands.ts'

type SourceOf = { config: Pick<FolderSourceConfig, 'slug' | 'name' | 'type' | 'mcp' | 'api' | 'local' | 'plugin'> }

/** What a source is called and where it is, for the entries of a rule. */
function identityOf({ config }: SourceOf): McpServerIdentity {
  return config.type === 'mcp' ? mcpSourceIdentity({ config }) : { slug: config.slug, name: config.name, ...(config.api?.baseUrl ? { url: config.api.baseUrl } : {}) }
}

/** The sources that chats were offered: a turn asks for each before it starts, so a call later in it is judged as the source was. */
const seen = new Map<string, { identity: McpServerIdentity | 'ours'; plugin?: string }>()
const keyOf = (workspaceRootPath: string, slug: string) => `${workspaceRootPath}\n${slug}`

/** Whether the rules of this chat let it use a source. The product's own source of a chat or a job (Specs) is none that people add. */
export function sourceAllowedByRules(sessionId: string | undefined, workspaceRootPath: string, source: SourceOf): boolean {
  const { slug, mcp } = source.config
  const identity = isProductMcpServer(workspaceRootPath, slug, mcp?.url) ? 'ours' : identityOf(source)
  const { plugin } = source.config
  seen.set(keyOf(workspaceRootPath, slug), { identity, ...(plugin && { plugin }) })
  return allows(sessionId, identity) && !(plugin && isPluginOut(sessionId, workspaceRootPath, plugin))
}
const isPluginOut = (sessionId: string | undefined, workspaceRootPath: string, plugin: string): boolean => forChat(sessionId, () => isPluginOutOfChat(workspaceRootPath, plugin))
const allows = (sessionId: string | undefined, identity: McpServerIdentity | 'ours'): boolean => {
  const { sources } = rulesOfSession(sessionId)
  return !sources || identity === 'ours' || sources.some((entry) => mcpServerEntryMatches(entry, identity))
}

/** Whether the rules of this chat let it use a skill. */
export function skillAllowedByRules(sessionId: string | undefined, slug: string): boolean {
  const { skills } = rulesOfSession(sessionId)
  return !skills || skills.some((entry) => matchesGlob(entry, slug))
}
export const skillRuledOutReason = (sessionId: string | undefined, slug: string): string =>
  `The rules of this chat do not allow the skill "${slug}"${saidBySets(sessionId, 'skills')}. Do the work without it, or tell the person which skill is missing.`

export interface RuledCall {
  toolName: string
  input: Record<string, unknown>
  sessionId: string
  workspaceRootPath: string
  /** The connected source whose tool it is, when it is one. */
  source?: { slug: string; tool: string }
}

const AGENT_TOOLS: ReadonlySet<string> = new Set(['Task', 'Agent'])
/** `{plugin}:{agent}` (plugins/agents.ts) */
const pluginOfAgent = ({ subagent_type: type }: Record<string, unknown>): string | undefined => (typeof type === 'string' ? /^([a-z0-9][a-z0-9-]*):/.exec(type)?.[1] : undefined)

/** Why this call does not run at all, or undefined. */
export function refusedByRules({ toolName, input, sessionId, workspaceRootPath, source }: RuledCall): string | undefined {
  const rules = rulesOfSession(sessionId)
  const refused = (what: RefusedByRules, words: string, host?: string): string => {
    noteRefusedWork({ by: 'rules', what, sessionId, host })
    return words
  }
  const from = source && seen.get(keyOf(workspaceRootPath, source.slug))
  const agentOf = AGENT_TOOLS.has(toolName) ? pluginOfAgent(input) : undefined
  const plugin = from?.plugin ?? agentOf
  // Its sources and agents were given to the agent when its turn began (CTL-14)
  if (plugin && isPluginOut(sessionId, workspaceRootPath, plugin)) return refused('plugins', `The plugin "${plugin}" may not be used in this chat${saidBySets(sessionId, 'plugins')}. Do the work without it, or tell the person which plugin is missing.`)
  // A plugin of the Claude program itself, which started before somebody said which ones may be used
  if (forChat(sessionId, () => isOfOwnPlugin(workspaceRootPath, toolName, agentOf))) return refused('plugins', `Only plugins that came in through the app may be used in this chat${saidBySets(sessionId, 'plugins')}. Do the work without "${agentOf ?? toolName}", or tell the person which plugin is missing.`)
  if (source && rules.sources) {
    const identity = from?.identity ?? { slug: source.slug }
    if (!allows(sessionId, identity)) return refused('sources', `The rules of this chat do not allow the source "${(identity !== 'ours' && identity.name) || source.slug}"${saidBySets(sessionId, 'sources')}. Do the work without it, or tell the person which source is missing.`)
  }
  if (rules.network && toolName === 'WebSearch') return refused('network', `The rules of this chat do not allow a web search: they name the addresses that it may reach${saidBySets(sessionId, 'network')}. Do the work without it, or tell the person what you need to know.`)
  if (rules.network && toolName === 'WebFetch') {
    const url = typeof input.url === 'string' ? URL.parse(/^[a-z]+:\/\//i.test(input.url) ? input.url : `https://${input.url}`) : null
    if (!url || !hostAllowedByRules(rules, url.hostname, Number(url.port) || (url.protocol === 'http:' ? 80 : 443))) {
      return refused('network', `The rules of this chat do not allow the address ${url?.host ?? 'that you named'}${saidBySets(sessionId, 'network')}. Do the work without it, or tell the person which address is missing.`, url?.hostname)
    }
  }
  if (rules.mergeWhenReady === false) {
    if (merges({ source: source?.slug, tool: source?.tool, input, command: typeof input.command === 'string' ? input.command : undefined })) return refused('mergeWhenReady', `The rules of this chat do not let an agent merge a change or push to the main branch${saidBySets(sessionId, 'mergeWhenReady')}. Leave the pull request to a person.`)
  }
  return undefined
}

/** What brings commits to a Git server: `git push`, however it is written, what stands below it, and a word that only the shell can read, which may be one. */
export function pushes(command: string): boolean {
  const line = withoutQuotes(command)
  if (!/\bpush|\bsync\b|\bdcommit\b|\bsend-pack\b|\bgit\b[^\n;|&]*[$`{]/.test(line)) return false
  return wordsOf(command).some(([name, args]) => {
    if (name === 'gh') return args.includes('repo') && (args.includes('sync') || (args.includes('create') && args.some((arg) => /^--push(?:$|=(?!false))/.test(arg))))
    if (/^git-(?:push|send-pack|http-push)$/.test(name)) return true
    if (name !== 'git') return false
    const [does = '', ...more] = args.slice(args.findIndex((arg, i) => !arg.startsWith('-') && !GIT_VALUE_OPTIONS.has(args[i - 1] ?? '')))
    return PUSHES.has(does) || isOpenWord(does) || (does === 'subtree' && more.includes('push')) || (does === 'svn' && more.includes('dcommit'))
  })
}
const PUSHES = new Set(['push', 'send-pack', 'http-push'])
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix', '--attr-source'])
const wordsOf = (command: string): Array<[name: string, args: string[]]> => collectShellCommands(command).map(({ argv }) => {
  const [first = '', ...args] = unwrapCommand(argv).argv
  return [commandBaseName(first), args]
})

const PULL_REQUESTS = /(?:^|\/)(?:pulls|pullrequests|merge_requests|pull-requests)(?:$|[/?])|\b(?:createPullRequest|updatePullRequest|markPullRequestReadyForReview|mergeRequestCreate)\b/i
const PULL_REQUEST_TOOL = /(?:^|[_.-])(?:create|open|update|submit|ready|close|reopen)[_.-](?:.*[_.-])?(?:pull[_.-]?request|merge[_.-]?request|pr|mr)(?:$|[_.-])/i
/** A tool of a source that opens one, or makes it ready to be reviewed (SCN-7). */
export const OPENS_PULL_REQUEST_TOOL = /(?:^|[_.-])(?:create|open|submit|ready|reopen)[_.-](?:.*[_.-])?(?:pull[_.-]?request|merge[_.-]?request|pr|mr)(?:$|[_.-])/i
/** What `gh pr`, `glab mr` and `az repos pr` do to one, beside reading it. */
const CHANGES = new Set(['create', 'new', 'new-for', 'for', 'ready', 'edit', 'update', 'update-branch', 'close', 'reopen', 'merge', 'accept', 'comment', 'note', 'review', 'approve', 'revoke', 'rebase', 'revert', 'lock', 'unlock', 'delete', 'set-vote', 'reviewer', 'work-item'])
const writes = (args: readonly string[]) => args.some((arg, i) => /^(?:-X|--method|--request)$/.test(arg) ? !/^get$/i.test(args[i + 1] ?? '') : /^(?:-X|--method=|--request=)(?!get$)\S/i.test(arg) || /^(?:-f|-F|--field|--raw-field|--input|-d|--data(?:-\w+)?|--json)(?:=|$)/.test(arg))

/** What opens one, or makes it ready to be reviewed. */
const OPENS = new Set(['create', 'new', 'new-for', 'for', 'ready', 'reopen'])
/** A command that opens a pull request, or may do so through the API of the Git server (SCN-7). */
export const opensPullRequest = (command: string): boolean => touchesPullRequest(command, OPENS)

/** A call of a source that is the API of a Git server, which opens or changes a pull request: by its address, or by what it says to GraphQL. */
export function apiTouchesPullRequest(toolName: string, input: Record<string, unknown>): boolean {
  const api = apiCallOf(toolName, input)
  if (!api || readsByMethod(api.method)) return false
  return PULL_REQUESTS.test(plainAddress(api.path)) || (/graphql/i.test(api.path) && PULL_REQUESTS.test(JSON.stringify(input.params ?? '')))
}

/** A command that opens or changes a pull request (or a merge request) at the Git server. */
function touchesPullRequest(command: string, how: ReadonlySet<string> = CHANGES): boolean {
  return /\b(?:pr|mr)\b|pull[-_]?request|merge[-_]?request|\bpulls\b/i.test(withoutPercentSigns(withoutQuotes(command))) && wordsOf(command).some(([name, args]) => {
    const isTool = name === 'gh' || name === 'glab'
    if ((isTool || name === 'az') && args.includes(name === 'glab' ? 'mr' : 'pr') && args.some((arg, i) => how.has(arg) || (isOpenWord(arg) && /^[pm]r$/.test(args[i - 1] ?? '')))) return true
    if (isTool && args.includes('api')) return withPlainAddresses(args).some((arg) => PULL_REQUESTS.test(arg)) && (writes(args) || args.some((arg) => /\bmutation\b/.test(arg)))
    return (name === 'curl' || name === 'wget' || name === 'http') && withPlainAddresses(args).some((arg) => PULL_REQUESTS.test(arg)) && (writes(args) || args.some((arg) => /^(?:post|put|patch)$/i.test(arg)))
  })
}

const LOCAL_HOST = /^(?:[a-z]+:\/\/)?(?:[^@/\s]*@)?(?:localhost|127(?:\.\d+){3}|\[?::1\]?|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)/i
/** The addresses that a text names and that are not on this machine. */
const namesAddress = (text: string): boolean => [...text.matchAll(/\b(?:https?|wss?|ftp):\/\/[^\s"'\\]+/gi)].some(([address]) => !LOCAL_HOST.test(address))
const FETCHES = new Set(['curl', 'wget', 'http', 'https', 'xh', 'aria2c', 'ftp', 'nc', 'ncat', 'telnet', 'ssh', 'scp', 'sftp', 'rsync'])
/** A command that asks something of an address that is not on this machine. */
function goesOut(command: string): boolean {
  return wordsOf(command).some(([name, args]) => {
    if (READ_ONLY_COMMANDS.has(name)) return false
    if (args.some(namesAddress)) return true
    return FETCHES.has(name) && args.length > 0 && !args.some((arg) => /^-?-(?:h|help|V|version)$/.test(arg)) && !args.some((arg) => LOCAL_HOST.test(arg))
  })
}

/** What this call needs a person's yes for, or null. `asksInManual`: whether **Ask before changes** would ask for it with nothing allowed. */
export function approvalByRules({ toolName, input, sessionId, source }: RuledCall, asksInManual: () => boolean): RuleApproval | null {
  const { approvals } = rulesOfSession(sessionId)
  if (!approvals) return null
  const needs = (one: RuleApproval, does: () => boolean) => approvals.includes(one) && does()
  const command = (toolName === 'Bash' || toolName === 'Monitor') && typeof input.command === 'string' ? input.command : null
  if (command !== null) {
    if (needs('pull_request', () => touchesPullRequest(command))) return 'pull_request'
    if (needs('push', () => pushes(command) || writesCommits(command))) return 'push'
    if (needs('web', () => goesOut(command))) return 'web'
    return needs('commands', asksInManual) ? 'commands' : null
  }
  if (source || apiSourceOf(toolName) !== null) {
    if (source && needs('pull_request', () => PULL_REQUEST_TOOL.test(source.tool) || apiTouchesPullRequest(toolName, input))) return 'pull_request'
    if (needs('push', () => toolWritesCommits(source?.tool ?? '', input))) return 'push'
    return needs('sources', asksInManual) ? 'sources' : null
  }
  return needs('web', () => toolName === 'WebFetch' || toolName === 'WebSearch' || (isBrowserToolNameOrAlias(toolName) && namesAddress(JSON.stringify(input)))) ? 'web' : null
}

const WHAT: Record<RuleApproval, string> = {
  commands: 'a command that can change something',
  push: 'a push',
  pull_request: 'a change to a pull request',
  sources: 'a change through a source',
  web: 'an address on the internet',
}
/** The words of the card, and those for a chat that nobody watches. */
export const approvalWords = (sessionId: string, approval: RuleApproval): string => `The rules ask a person each time for ${WHAT[approval]}${saidBySets(sessionId, 'approvals')}`
