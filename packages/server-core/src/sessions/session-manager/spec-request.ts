/**
 * Spec agent sessions (E5): the first message is the spec request.
 *
 * When a session runs as the Spec agent and its first user message does not
 * mention an existing spec (`[spec:<name>]`, as the Specs panel's "+" and
 * "Review" prompts do), the message starts a new spec: the server creates the
 * spec folder with starter documents (feature: requirements.md, bugfix:
 * bugfix.md, plus design.md and tasks.md) and tells the agent, for that turn,
 * where it is and what to write first.
 */

import { RPC_CHANNELS, type SendMessageOptions } from '@nexgile/shared/protocol'
import { BUGFIX_AGENT_ID, isSpecWritingAgentId } from '@nexgile/shared/agents'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import {
  createSpec,
  nextAvailableSpecName,
  parseSpecMentions,
  specExists,
  getSpecDir,
  SPEC_DOC_FILE_NAMES,
  type SpecType,
} from '@nexgile/shared/specs'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** Words of the request used for the spec folder name. */
const SPEC_NAME_WORDS = 6
/** Characters of the request written into the starter documents. */
const SPEC_DESCRIPTION_CHARS = 600

/** Escape a value for a quoted XML-ish attribute. */
function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Plain text of a request: mentions, tags and markdown markers removed. */
function plainRequestText(message: string): string {
  return message
    .replace(/\[[a-z]+:[^\]]*\]/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[`*_#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Folder name for a request: its first words ("Add a dark mode toggle to settings" → "add-a-dark-mode-toggle-to"). */
export function specNameFromRequest(message: string): string {
  return plainRequestText(message).split(' ').slice(0, SPEC_NAME_WORDS).join(' ')
}

/** The project root of a session: where its `.nexgile/` lives. */
export function sessionProjectRoot(managed: Pick<ManagedSession, 'workspace' | 'workingDirectory'>): string {
  return resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
}

/** The turn context that tells the Spec agent which spec this request starts and what to write. */
export function formatSpecRequestContext(name: string, type: SpecType, specDir: string): string {
  const firstDoc = type === 'bugfix' ? SPEC_DOC_FILE_NAMES.bugfix : SPEC_DOC_FILE_NAMES.requirements
  const firstStep = type === 'bugfix'
    ? `Investigate the bug in the code, then write ${firstDoc} (Current Behaviour, Expected Behaviour, Unchanged Behaviour, Root Cause)`
    : `Write ${firstDoc}: an introduction and numbered requirements with user stories and EARS acceptance criteria`
  return [
    `<spec_request type="${type}" name="${escapeAttr(name)}" path="${escapeAttr(specDir)}">`,
    `The user's message above starts a new ${type === 'bugfix' ? 'bugfix' : 'feature'} spec. Its folder was created with starter documents at the path above (${firstDoc}, design.md, tasks.md); replace their placeholders.`,
    `${firstStep}, from the user's request and what you find in the project. Then summarise it and ask the user to review it before you write design.md.`,
    `</spec_request>`,
  ].join('\n')
}

/**
 * When this turn is a Spec agent session's spec request, create the spec (once per session) and
 * return the turn context for it; otherwise null.
 */
export function prepareSpecRequest(
  this: SessionManager,
  managed: ManagedSession,
  message: string,
  options: SendMessageOptions | undefined,
): string | null {
  if (!isSpecWritingAgentId(managed.agentId) || options?.hidden) return null

  const projectRoot = sessionProjectRoot(managed)
  // The Bug Fix agent always starts a bugfix spec (E5-5); the Spec agent asks Feature or Bug
  const type: SpecType = managed.agentId === BUGFIX_AGENT_ID || options?.specType === 'bugfix' ? 'bugfix' : 'feature'

  // A retry of the request turn (auth refresh, source activation) reuses the spec it created
  if (managed.specRequestName) {
    const visibleUserMessages = managed.messages.filter(m => m.role === 'user' && !m.hidden).length
    if (visibleUserMessages > 1 || !specExists(projectRoot, managed.specRequestName)) return null
    return formatSpecRequestContext(managed.specRequestName, managed.specRequestType ?? type, getSpecDir(projectRoot, managed.specRequestName))
  }

  // Only the first message, and not when it works on an existing spec ("+" / Review prompts)
  const visibleUserMessages = managed.messages.filter(m => m.role === 'user' && !m.hidden).length
  if (visibleUserMessages !== 1 || parseSpecMentions(message).length > 0) return null
  const request = plainRequestText(message)
  if (!request) return null

  try {
    const name = nextAvailableSpecName(projectRoot, specNameFromRequest(message))
    const spec = createSpec(projectRoot, name, type, {
      description: request.length > SPEC_DESCRIPTION_CHARS ? `${request.slice(0, SPEC_DESCRIPTION_CHARS - 1)}…` : request,
    })
    managed.specRequestName = spec.name
    managed.specRequestType = type
    sessionLog.info(`Session ${managed.id}: spec request created ${type} spec "${spec.name}" in ${spec.path}`)
    this.eventSink?.(RPC_CHANNELS.specs.CHANGED, { to: 'workspace', workspaceId: managed.workspace.id }, managed.workspace.id, projectRoot)
    return formatSpecRequestContext(spec.name, type, spec.path)
  } catch (error) {
    sessionLog.warn(`Session ${managed.id}: could not create the spec for the request:`, error)
    return null
  }
}
