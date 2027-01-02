/**
 * AGT-3.2: skills in the question box. A skill is SSK-1's project skill (the built-in ones are the project's own
 * copies, SSK-3); a question may carry one (`skillId`), whose instructions the agent follows for that question.
 *
 * - **The "/" menu.** Typing "/" at the start of the box or after a space opens a list of the project's skills,
 *   grouped by category; the letters typed after it filter by name and title. The arrow keys move (Home and End to the
 *   first and last), Enter or Tab chooses, Escape closes it without choosing (the box keeps the text). Choosing takes
 *   the "/…" out of the box and shows the skill above it.
 * - **Suggested skills.** Above the box, the skills of the categories the page declares (`AgentTarget.skills`, or what
 *   the page's target implies: a work item's are the work item skills, a requirements document's the requirements
 *   skills), at most four.
 * - **Used skill.** An answer names the skills that reached the agent (`skills` on the message).
 *
 * The list is read once per project and page load (`specs.skills.list`, a person's `specs.document.read`, Viewers
 * included) and again when the menu opens after a minute. The server checks the choice again when the question is
 * sent (404 `skill_not_found`).
 */
import { useSyncExternalStore } from 'react'
import { LIBRARY_SKILL_SOURCE_PREFIX, SKILL_CATEGORIES, type AgentChatMessageContext, type AgentChatMessageSkill, type PlatformClient, type SkillCategoryName, type SkillSummary } from '@nexgile/platform-client'
import { folded, holdsWords } from '../../../shell/find-words'
import { compareNames } from '../../by-name'

/** A skill the person may choose. */
export interface ChatSkill {
  id: string
  name: string
  title: string
  description: string | null
  category: SkillCategoryName
  /** A built-in skill's copy (SSK-3), not one the team wrote or took from the Skills Library. */
  builtin: boolean
  /** A copy of a skill of the organisation's Skills Library, or the skill that was published as one (SSK-4). */
  library?: boolean
  /** A built-in copy's source (`builtin/draft-test-cases`), null for one the team wrote (TST-2.2 finds its skill by it). */
  source?: string | null
}

export const chatSkillOf = (s: Pick<SkillSummary, 'id' | 'name' | 'title' | 'description' | 'category' | 'source'>): ChatSkill => ({
  id: s.id,
  name: s.name,
  title: s.title,
  description: s.description,
  category: s.category,
  builtin: s.source !== null && !s.source.startsWith(LIBRARY_SKILL_SOURCE_PREFIX),
  library: s.source?.startsWith(LIBRARY_SKILL_SOURCE_PREFIX) ?? false,
  source: s.source,
})

// ── the "/" in the box ──────────────────────────────────────────────────────

/** The "/…" the caret is at: its text after the "/" and where it starts and ends in the box. */
export interface SlashQuery {
  query: string
  start: number
  end: number
}

/** Letters a skill name or title may hold after "/": no space, at most 64 (a name's length). */
const SLASH_AT_CARET = /(^|\s)\/([^\s/]{0,64})$/u

/** The "/…" right before the caret, at the start of the box or after a space; null otherwise. */
export function slashQueryAt(draft: string, caret: number): SlashQuery | null {
  if (caret < 0 || caret > draft.length) return null
  const before = draft.slice(0, caret)
  const m = SLASH_AT_CARET.exec(before)
  if (!m) return null
  const query = m[2] ?? ''
  const start = before.length - query.length - 1
  // the "/" must be followed by nothing or by the end of a word: "/rev|iew" is not a choice in the middle of a word
  const after = draft.slice(caret)
  if (after !== '' && !/^\s/u.test(after)) return null
  return { query, start, end: caret }
}

/** The box without the "/…" the person chose a skill from, and where the caret goes. */
export function withoutSlash(draft: string, q: SlashQuery): { draft: string; caret: number } {
  const before = draft.slice(0, q.start)
  let after = draft.slice(q.end)
  // one space is enough where the "/…" stood between two words
  if (before.endsWith(' ') && after.startsWith(' ')) after = after.slice(1)
  return { draft: before + after, caret: before.length }
}

// ── filtering ───────────────────────────────────────────────────────────────

/** How well a skill matches: 0 a name or title that starts with it, 1 a word that does, 2 anywhere; null none. */
export function matchRank(skill: Pick<ChatSkill, 'name' | 'title'>, query: string): number | null {
  const q = folded(query.trim())
  if (q === '') return 0
  const name = folded(skill.name)
  const title = folded(skill.title)
  if (name.startsWith(q) || title.startsWith(q)) return 0
  const words = [...name.split('-'), ...title.split(/[\s\p{P}]+/u)].filter(Boolean)
  if (words.some((w) => w.startsWith(q))) return 1
  if (holdsWords(query, skill.name, skill.title)) return 2
  return null
}

export interface SkillGroup {
  category: SkillCategoryName
  skills: ChatSkill[]
}

/** The skills that match, grouped by category in `SKILL_CATEGORIES` order, best matches first, then by title. */
export function filterSkills(skills: readonly ChatSkill[], query: string): SkillGroup[] {
  const ranked = skills.map((s) => ({ s, rank: matchRank(s, query) })).filter((x): x is { s: ChatSkill; rank: number } => x.rank !== null)
  return SKILL_CATEGORIES.map((category) => ({
    category,
    skills: ranked
      .filter((x) => x.s.category === category)
      .sort((a, b) => a.rank - b.rank || compareNames(a.s.title, b.s.title) || compareNames(a.s.name, b.s.name))
      .map((x) => x.s),
  })).filter((g) => g.skills.length > 0)
}

/** The menu's options in the order it shows them. */
export const flatSkills = (groups: readonly SkillGroup[]): ChatSkill[] => groups.flatMap((g) => g.skills)

/** Where a key moves the menu's active option (wrapping around); null for a key that does not move it. */
export function menuMove(active: number, count: number, key: string): number | null {
  if (count === 0) return null
  switch (key) {
    case 'ArrowDown':
      return active < 0 ? 0 : (active + 1) % count
    case 'ArrowUp':
      return active < 0 ? count - 1 : (active - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

// ── suggestions ─────────────────────────────────────────────────────────────

/** The categories a document's kind suggests. */
export function documentSkillCategories(kind: string): SkillCategoryName[] {
  switch (kind) {
    case 'requirements':
    case 'bugfix':
    case 'product':
    case 'feature':
      return ['requirements']
    case 'design':
    case 'system_design':
      return ['design']
    case 'tasks':
      return ['work_items']
    case 'knowledge':
      return ['knowledge']
    default:
      return []
  }
}

/** The categories a page's target implies, when the page declared none (a document's are the editor's to declare). */
export function contextSkillCategories(context: AgentChatMessageContext | null | undefined): SkillCategoryName[] {
  if (!context) return []
  switch (context.kind) {
    case 'workItem':
      return ['work_items', 'tests']
    case 'feedbackItem':
    case 'theme':
      return ['feedback']
    case 'knowledgeFile':
      return ['knowledge']
    case 'testBug':
      return ['tests']
    case 'document':
      return []
    case 'page':
      switch (context.page) {
        case 'specs':
          return ['requirements', 'design']
        case 'items':
          return ['work_items']
        case 'feedback':
          return ['feedback']
        case 'product':
          return ['requirements']
        case 'design':
          return ['design']
        case 'knowledge':
          return ['knowledge']
        default:
          return []
      }
  }
}

/** How many skills the chips above the box show. */
export const SUGGESTED_SKILLS = 4

/**
 * GRN-8: a copy of Nexgile's writing rules (`writing-rules/requirements`, `…/design`, `…/work-items`, SSK-2): the agent
 * reads it by itself before it writes that kind, so it is no task to suggest. It stays in the "/" menu.
 */
export const isWritingRules = (s: Pick<ChatSkill, 'source'>): boolean => typeof s.source === 'string' && s.source.startsWith('writing-rules/')

/**
 * A skill whose chip would take the place of one a person runs on every document; it is chosen in the "/" menu:
 * - RPL-2: Data migration mapping, for a spec that moves data only;
 * - SCP-5: Quality targets, which **Choose quality targets** in the document's toolbar offers (Let the agent ask);
 * - SCP-1: Demand list, which works on a list of demands and not on a document;
 * - SCP-12: Missing topics, which looks at the whole project; its button is on the page Topics;
 * - RPO-10: Compare releases, which works on two releases; its button is on the page Releases;
 * - SCP-6: Questions for each role, whose button is on the page Questions for people;
 * - SCP-10: Bring copies together, which works on two documents; its button is in the project's settings, Variants;
 * - SCP-14: Link requirements to goals, which works on every requirement of the project; its button is on the page Goals;
 * - DSI-7: Describe AI behaviour, for a feature that uses AI only; **AI behaviour** in the document's toolbar offers it;
 * - KNW-5: Clickable designs and slides; the document's menu and the page of a drawing offer it;
 * - PGE-7: One-page summary; the menu of the product overview, of a folder and of a spec offers it.
 */
const MENU_ONLY: ReadonlySet<string> = new Set(['builtin/bring-copies-together', 'builtin/clickable-design', 'builtin/compare-releases', 'builtin/data-migration-mapping', 'builtin/demand-list', 'builtin/describe-ai-behavior', 'builtin/executive-summary', 'builtin/link-to-goals', 'builtin/missing-topics', 'builtin/parity', 'builtin/quality-targets', 'builtin/questions-for-roles'])

/**
 * The page's suggested skills: those of its categories, in the categories' order, then by title; at most four. The
 * skills of `MENU_ONLY` are left out, and so are the writing rules (GRN-8: they took a chip from the skills a person runs on a requirements document, such as
 * Review requirements).
 */
export function suggestedSkills(skills: readonly ChatSkill[], categories: readonly SkillCategoryName[], max = SUGGESTED_SKILLS): ChatSkill[] {
  if (categories.length === 0) return []
  return categories.flatMap((c) => skills.filter((s) => s.category === c && !isWritingRules(s) && !MENU_ONLY.has(s.source ?? '')).sort((a, b) => compareNames(a.title, b.title))).slice(0, max)
}

// ── what a message names ────────────────────────────────────────────────────

/** A message's skills as the line under it names them: titles, a deleted one marked. */
export function skillTitles(skills: readonly AgentChatMessageSkill[] | undefined, deletedMark: (title: string) => string): string[] {
  return (skills ?? []).map((s) => (s.deleted ? deletedMark(s.title) : s.title))
}

// ── the project's skills, read once ─────────────────────────────────────────

export type SkillsClient = Pick<PlatformClient, 'call'>

/** The skill a sent question carried, to send again: as the menu has it, or by its name while the menu has not read its list. */
export function skillOfSent(sent: AgentChatMessageSkill | undefined, skills: readonly ChatSkill[]): ChatSkill | null {
  if (!sent || sent.deleted) return null
  return skills.find((s) => s.id === sent.id) ?? { id: sent.id, name: sent.name, title: sent.title, description: null, category: 'general', builtin: false }
}

export interface SkillsState {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  skills: ChatSkill[]
}

export interface SkillsSource {
  snapshot(): SkillsState
  subscribe(listener: () => void): () => void
  /** Reads the list unless it is being read, or was read within the last minute (`force`: in any case). */
  load(opts?: { force?: boolean }): Promise<void>
}

/** How long a list read is used before the menu reads it again. */
export const SKILLS_FRESH_MS = 60_000

export function createSkillsSource(client: SkillsClient, orgId: string, projectId: string, now: () => number = Date.now): SkillsSource {
  let state: SkillsState = { status: 'idle', skills: [] }
  let readAt = -Infinity
  let reading: Promise<void> | null = null
  const listeners = new Set<() => void>()
  const set = (next: SkillsState) => {
    state = next
    for (const l of [...listeners]) l()
  }
  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load(opts = {}) {
      if (reading) return reading
      if (!opts.force && state.status === 'ready' && now() - readAt < SKILLS_FRESH_MS) return Promise.resolve()
      // a list already shown stays while it is read again
      if (state.status !== 'ready') set({ status: 'loading', skills: state.skills })
      reading = client
        .call('specs.skills.list', { params: { orgId, projectId } })
        .then(
          (list) => {
            readAt = now()
            set({ status: 'ready', skills: list.items.map(chatSkillOf) })
          },
          () => {
            if (state.status !== 'ready') set({ status: 'failed', skills: [] })
          },
        )
        .finally(() => {
          reading = null
        })
      return reading
    },
  }
}

const sources = new Map<string, SkillsSource>()

/** The project's one source (the drawer and the Agent page share it). */
export function skillsSourceFor(client: SkillsClient, orgId: string, projectId: string): SkillsSource {
  const key = `${orgId}:${projectId}`
  let s = sources.get(key)
  if (!s) {
    s = createSkillsSource(client, orgId, projectId)
    sources.set(key, s)
  }
  return s
}

const IDLE: SkillsState = { status: 'idle', skills: [] }
const noop = () => () => {}

export function useSkills(source: SkillsSource | null): SkillsState {
  return useSyncExternalStore(source?.subscribe ?? noop, source?.snapshot ?? (() => IDLE), source?.snapshot ?? (() => IDLE))
}
