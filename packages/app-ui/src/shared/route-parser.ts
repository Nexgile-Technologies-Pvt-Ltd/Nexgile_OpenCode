/**
 * Route Parser
 *
 * Parses route strings back into structured navigation objects.
 * Used by both the navigate() function and deep link handler.
 *
 * Supports route formats:
 * - Action: action/{name}[/{id}] - Trigger side effects
 * - Compound: {filter}[/session/{sessionId}] - View routes for full navigation state
 */

import { HOOK_ROUTE_SCOPES, parseArtifactRouteSegments } from './types'
import type {
  HookScope,
  NavigationState,
  SessionFilter,
  SourceFilter,
  AutomationFilter,
  RightSidebarPanel,
} from './types'
import { isValidSettingsSubpage, type SettingsSubpage } from './settings-registry'
import { isAppViewPrefix } from '@nexgile/shared/utils/app-link'

// =============================================================================
// Route Types
// =============================================================================

export type RouteType = 'action' | 'view'

export interface ParsedRoute {
  type: RouteType
  name: string
  id?: string
  params: Record<string, string>
}

// =============================================================================
// Compound Route Types (new format)
// =============================================================================

export type NavigatorType = 'sessions' | 'sources' | 'skills' | 'specs' | 'steering' | 'automations' | 'hooks' | 'projects' | 'pages' | 'artifacts' | 'workflows' | 'workItems' | 'allWork' | 'settings'

export interface ParsedCompoundRoute {
  /** The navigator type */
  navigator: NavigatorType
  /** Session filter (only for sessions navigator) */
  sessionFilter?: SessionFilter
  /** Source filter (only for sources navigator) */
  sourceFilter?: SourceFilter
  /** Automation filter (only for automations navigator) */
  automationFilter?: AutomationFilter
  /** Sessions presentation mode (only for sessions navigator). 'board' = Kanban view. */
  viewMode?: 'list' | 'board'
  /** Details page info (null for empty state) */
  details: {
    type: string
    id: string
  } | null
}

// =============================================================================
// Compound Route Parsing
// =============================================================================

/** `{scope}/{name}` id of a steering file route. */
export function parseSteeringRouteId(id: string): { scope: 'workspace' | 'global' | 'team'; name: string } | null {
  const slash = id.indexOf('/')
  if (slash < 0) return null
  const scope = id.slice(0, slash)
  const name = id.slice(slash + 1)
  if ((scope !== 'workspace' && scope !== 'global' && scope !== 'team') || !name) return null
  return { scope, name }
}

/**
 * Check if a route is a compound route (new format)
 */
export function isCompoundRoute(route: string): boolean {
  return isAppViewPrefix(route.split('?')[0].split('/')[0])
}

/**
 * Parse a compound route into structured navigation
 *
 * Examples:
 *   'allSessions' -> { navigator: 'sessions', sessionFilter: { kind: 'allSessions' }, details: null }
 *   'allSessions/session/abc123' -> { navigator: 'sessions', sessionFilter: { kind: 'allSessions' }, details: { type: 'session', id: 'abc123' } }
 *   'flagged/session/abc123' -> { navigator: 'sessions', sessionFilter: { kind: 'flagged' }, details: { type: 'session', id: 'abc123' } }
 *   'sources' -> { navigator: 'sources', details: null }
 *   'sources/api' -> { navigator: 'sources', sourceFilter: { kind: 'type', sourceType: 'api' }, details: null }
 *   'sources/mcp' -> { navigator: 'sources', sourceFilter: { kind: 'type', sourceType: 'mcp' }, details: null }
 *   'sources/local' -> { navigator: 'sources', sourceFilter: { kind: 'type', sourceType: 'local' }, details: null }
 *   'sources/source/github' -> { navigator: 'sources', details: { type: 'source', id: 'github' } }
 *   'sources/api/source/gmail' -> { navigator: 'sources', sourceFilter: { kind: 'type', sourceType: 'api' }, details: { type: 'source', id: 'gmail' } }
 *   'settings' -> { navigator: 'settings', details: null }  // navigator-only view
 *   'settings/shortcuts' -> { navigator: 'settings', details: { type: 'shortcuts', id: 'shortcuts' } }
 */
export function parseCompoundRoute(route: string): ParsedCompoundRoute | null {
  // Compound routes are pure slash-segment paths; defensively strip any query tail
  // so a stray `?x=y` never leaks into segment parsing (e.g. into a labelId).
  const [pathPart] = route.split('?')
  const segments = pathPart.split('/').filter(Boolean)
  if (segments.length === 0) return null

  const first = segments[0]

  // Kanban board — standalone route. A view of all sessions in board mode.
  // Encoded as its own prefix (not `allSessions/board`) so it never collides
  // with the positional `{filter}/session/{id}` detail parsing below.
  if (first === 'board') {
    return {
      navigator: 'sessions',
      sessionFilter: { kind: 'allSessions' },
      viewMode: 'board',
      details: null,
    }
  }

  // Settings navigator
  if (first === 'settings') {
    const subpage = segments[1]
    if (subpage === undefined) {
      // Bare `settings` route — navigator-only view (compact) / App fallback (desktop).
      return { navigator: 'settings', details: null }
    }
    // A page that is not there (an old link, a slip in the address) opens the settings themselves, not an empty window
    if (!isValidSettingsSubpage(subpage)) return { navigator: 'settings', details: null }
    return {
      navigator: 'settings',
      details: { type: subpage, id: subpage },
    }
  }

  // Sources navigator - supports type filters (api, mcp, local)
  if (first === 'sources') {
    if (segments.length === 1) {
      return { navigator: 'sources', details: null }
    }

    // Check for type filter: sources/api, sources/mcp, sources/local
    const validSourceTypes = ['api', 'mcp', 'local']
    if (validSourceTypes.includes(segments[1])) {
      const sourceType = segments[1] as 'api' | 'mcp' | 'local'
      const sourceFilter: SourceFilter = { kind: 'type', sourceType }

      // Check for source selection within filtered view: sources/api/source/{sourceSlug}
      if (segments[2] === 'source' && segments[3]) {
        return {
          navigator: 'sources',
          sourceFilter,
          details: { type: 'source', id: segments[3] },
        }
      }

      // Just the filter, no selection
      return { navigator: 'sources', sourceFilter, details: null }
    }

    // Unfiltered source selection: sources/source/{sourceSlug}
    if (segments[1] === 'source' && segments[2]) {
      return {
        navigator: 'sources',
        details: { type: 'source', id: segments[2] },
      }
    }

    return null
  }

  // Skills navigator
  if (first === 'skills') {
    if (segments.length === 1) {
      return { navigator: 'skills', details: null }
    }

    // skills/skill/{skillSlug}
    if (segments[1] === 'skill' && segments[2]) {
      return {
        navigator: 'skills',
        details: { type: 'skill', id: segments[2] },
      }
    }

    return null
  }

  // Hooks navigator: hooks, hooks/hook/{scope}/{id} (details id is "{scope}/{id}")
  if (first === 'hooks') {
    if (segments.length === 1) {
      return { navigator: 'hooks', details: null }
    }
    if (segments[1] === 'hook' && segments[2] && segments[3] && (HOOK_ROUTE_SCOPES as readonly string[]).includes(segments[2])) {
      return {
        navigator: 'hooks',
        details: { type: 'hook', id: `${segments[2]}/${segments[3]}` },
      }
    }
    return null
  }

  // Specs navigator
  if (first === 'specs') {
    if (segments.length === 1) {
      return { navigator: 'specs', details: null }
    }
    // specs/spec/{specName}
    if (segments[1] === 'spec' && segments[2]) {
      return {
        navigator: 'specs',
        details: { type: 'spec', id: segments[2] },
      }
    }
    return null
  }
  // Steering navigator: steering, steering/file/{workspace|global|team}/{name}
  if (first === 'steering') {
    if (segments.length === 1) {
      return { navigator: 'steering', details: null }
    }
    if (segments[1] === 'file' && (segments[2] === 'workspace' || segments[2] === 'global' || segments[2] === 'team') && segments[3]) {
      return {
        navigator: 'steering',
        details: { type: 'steering', id: `${segments[2]}/${segments[3]}` },
      }
    }
    return null
  }

  // Projects navigator
  if (first === 'projects') {
    if (segments.length === 1) {
      return { navigator: 'projects', details: null }
    }
    if (segments[1] === 'project' && segments[2]) {
      return {
        navigator: 'projects',
        details: { type: 'project', id: segments[2] },
      }
    }
    return null
  }

  // Workflows view: workflows/run/{workflowSlug}/{runId} (details id = "{slug}/{runId}")
  if (first === 'workflows') {
    if (segments.length === 1) {
      return { navigator: 'workflows', details: null }
    }
    if (segments[1] === 'run' && segments[2] && segments[3]) {
      return {
        navigator: 'workflows',
        details: { type: 'run', id: `${segments[2]}/${segments[3]}` },
      }
    }
    return null
  }

  // Work items (HND-03): work-items/item/{organisation}/{KEY} (details id = "{organisation}/{KEY}")
  if (first === 'work-items') {
    if (segments.length === 1) {
      return { navigator: 'workItems', details: null }
    }
    if (segments[1] === 'item' && segments[2] && segments[3]) {
      return {
        navigator: 'workItems',
        details: { type: 'item', id: `${segments[2]}/${segments[3]}` },
      }
    }
    return null
  }

  // The list of all chats and threads (CLI-8)
  if (first === 'all-work') return segments.length === 1 ? { navigator: 'allWork', details: null } : null

  // Pages navigator. The Pages home was replaced by the Artifacts gallery (ART-27 #260): a bare
  // `pages` (an old link, a saved place) lands on Artifacts; a page's own route still opens it.
  if (first === 'pages') {
    if (segments.length === 1) {
      return { navigator: 'artifacts', details: null }
    }
    if (segments[1] === 'page' && segments[2]) {
      return {
        navigator: 'pages',
        details: { type: 'page', id: segments[2] },
      }
    }
    return null
  }

  // Artifacts navigator: the gallery, `artifacts/<id>` or `artifacts/<id>/v/<n>`
  if (first === 'artifacts') {
    if (segments.length === 1) {
      return { navigator: 'artifacts', details: null }
    }
    const details = parseArtifactRouteSegments(segments.slice(1))
    if (!details) return null
    return {
      navigator: 'artifacts',
      details: { type: 'artifact', id: details.version ? `${details.artifactId}/v/${details.version}` : details.artifactId },
    }
  }

  // Automations navigator - supports type filters (scheduled, event, agentic)
  if (first === 'automations') {
    if (segments.length === 1) {
      return { navigator: 'automations', details: null }
    }

    // Check for type filter: automations/scheduled, automations/event, automations/agentic
    const validAutomationTypes = ['scheduled', 'event', 'agentic']
    if (validAutomationTypes.includes(segments[1])) {
      const automationType = segments[1] as 'scheduled' | 'event' | 'agentic'
      const automationFilter: AutomationFilter = { kind: 'type', automationType }

      // Check for automation selection within filtered view: automations/scheduled/automation/{automationId}
      if (segments[2] === 'automation' && segments[3]) {
        return {
          navigator: 'automations',
          automationFilter,
          details: { type: 'automation', id: segments[3] },
        }
      }

      // Just the filter, no selection
      return { navigator: 'automations', automationFilter, details: null }
    }

    // Unfiltered automation selection: automations/automation/{automationId}
    if (segments[1] === 'automation' && segments[2]) {
      return {
        navigator: 'automations',
        details: { type: 'automation', id: segments[2] },
      }
    }

    return null
  }

  // Sessions navigator (allSessions, flagged, state)
  let sessionFilter: SessionFilter
  let detailsStartIndex: number

  switch (first) {
    case 'allSessions':
      sessionFilter = { kind: 'allSessions' }
      detailsStartIndex = 1
      break
    case 'flagged':
      sessionFilter = { kind: 'flagged' }
      detailsStartIndex = 1
      break
    case 'archived':
      sessionFilter = { kind: 'archived' }
      detailsStartIndex = 1
      break
    case 'state':
      if (!segments[1]) return null
      // Cast is safe because we're constructing from URL
      sessionFilter = { kind: 'state', stateId: segments[1] as SessionFilter & { kind: 'state' } extends { stateId: infer T } ? T : never }
      detailsStartIndex = 2
      break
    case 'label':
      if (!segments[1]) return null
      // Label IDs are URL-decoded (simple slugs, no special characters expected)
      sessionFilter = { kind: 'label', labelId: decodeURIComponent(segments[1]) }
      detailsStartIndex = 2
      break
    case 'view':
      if (!segments[1]) return null
      sessionFilter = { kind: 'view', viewId: decodeURIComponent(segments[1]) }
      detailsStartIndex = 2
      break
    default:
      return null
  }

  // Check for details
  if (segments.length > detailsStartIndex) {
    const detailsType = segments[detailsStartIndex]
    const detailsId = segments[detailsStartIndex + 1]
    if (detailsType === 'session' && detailsId) {
      return {
        navigator: 'sessions',
        sessionFilter,
        details: { type: 'session', id: detailsId },
      }
    }
  }

  return {
    navigator: 'sessions',
    sessionFilter,
    details: null,
  }
}

/**
 * Build a compound route string from parsed state
 */
export function buildCompoundRoute(parsed: ParsedCompoundRoute): string {
  if (parsed.navigator === 'settings') {
    if (!parsed.details) return 'settings'
    return `settings/${parsed.details.type}`
  }

  if (parsed.navigator === 'sources') {
    // Build base from filter (sources, sources/api, sources/mcp, sources/local)
    let base = 'sources'
    if (parsed.sourceFilter?.kind === 'type') {
      base = `sources/${parsed.sourceFilter.sourceType}`
    }
    if (!parsed.details) return base
    return `${base}/source/${parsed.details.id}`
  }

  if (parsed.navigator === 'skills') {
    if (!parsed.details) return 'skills'
    return `skills/skill/${parsed.details.id}`
  }

  if (parsed.navigator === 'specs') {
    if (!parsed.details) return 'specs'
    return `specs/spec/${parsed.details.id}`
  }

  if (parsed.navigator === 'automations') {
    // Build base from filter (automations, automations/scheduled, automations/event, automations/agentic)
    let base = 'automations'
    if (parsed.automationFilter?.kind === 'type') {
      base = `automations/${parsed.automationFilter.automationType}`
    }
    if (!parsed.details) return base
    return `${base}/automation/${parsed.details.id}`
  }

  if (parsed.navigator === 'hooks') {
    if (!parsed.details) return 'hooks'
    return `hooks/hook/${parsed.details.id}`
  }
  if (parsed.navigator === 'steering') {
    if (!parsed.details) return 'steering'
    return `steering/file/${parsed.details.id}`
  }

  if (parsed.navigator === 'projects') {
    if (!parsed.details) return 'projects'
    return `projects/project/${parsed.details.id}`
  }

  if (parsed.navigator === 'pages') {
    if (!parsed.details) return 'pages'
    return `pages/page/${parsed.details.id}`
  }

  if (parsed.navigator === 'artifacts') {
    if (!parsed.details) return 'artifacts'
    return `artifacts/${parsed.details.id}`
  }

  if (parsed.navigator === 'workflows') {
    if (!parsed.details) return 'workflows'
    return `workflows/run/${parsed.details.id}`
  }

  if (parsed.navigator === 'allWork') return 'all-work'

  if (parsed.navigator === 'workItems') {
    if (!parsed.details) return 'work-items'
    return `work-items/item/${parsed.details.id}`
  }

  // Sessions navigator
  // Board is a standalone view of all sessions; emit its own prefix.
  if (parsed.viewMode === 'board') return 'board'

  let base: string
  const filter = parsed.sessionFilter
  if (!filter) return 'allSessions'

  switch (filter.kind) {
    case 'allSessions':
      base = 'allSessions'
      break
    case 'flagged':
      base = 'flagged'
      break
    case 'archived':
      base = 'archived'
      break
    case 'state':
      base = `state/${filter.stateId}`
      break
    case 'label':
      base = `label/${encodeURIComponent(filter.labelId)}`
      break
    case 'view':
      base = `view/${encodeURIComponent(filter.viewId)}`
      break
    default:
      base = 'allSessions'
  }

  if (!parsed.details) return base
  return `${base}/session/${parsed.details.id}`
}

// =============================================================================
// Route Parsing
// =============================================================================

/**
 * Parse a route string into structured navigation
 *
 * Examples:
 *   'allSessions' -> { type: 'view', name: 'allSessions', params: {} }
 *   'allSessions/session/abc123' -> { type: 'view', name: 'session', id: 'abc123', params: { filter: 'allSessions' } }
 *   'settings/shortcuts' -> { type: 'view', name: 'shortcuts', params: {} }
 *   'action/new-session' -> { type: 'action', name: 'new-session', params: {} }
 */
export function parseRoute(route: string): ParsedRoute | null {
  try {
    // Check if this is a compound route (preferred format)
    if (isCompoundRoute(route)) {
      const compound = parseCompoundRoute(route)
      if (compound) {
        return convertCompoundToViewRoute(compound)
      }
    }

    // Parse action routes: action/{name}[/{id}]
    const [pathPart, queryPart] = route.split('?')
    const segments = pathPart.split('/').filter(Boolean)

    if (segments.length < 2) {
      return null
    }

    const type = segments[0]
    if (type !== 'action') {
      return null
    }

    const name = segments[1]
    const id = segments[2]

    // Parse query params
    const params: Record<string, string> = {}
    if (queryPart) {
      const searchParams = new URLSearchParams(queryPart)
      searchParams.forEach((value, key) => {
        params[key] = value
      })
    }

    return { type: 'action', name, id, params }
  } catch {
    return null
  }
}

/**
 * Convert a parsed compound route to ParsedRoute format (type: 'view')
 */
function convertCompoundToViewRoute(compound: ParsedCompoundRoute): ParsedRoute {
  // Settings
  if (compound.navigator === 'settings') {
    const subpage = compound.details?.type || 'app'
    if (subpage === 'app') {
      return { type: 'view', name: 'settings', params: {} }
    }
    return { type: 'view', name: subpage, params: {} }
  }

  // Sources
  if (compound.navigator === 'sources') {
    if (!compound.details) {
      return { type: 'view', name: 'sources', params: {} }
    }
    return { type: 'view', name: 'source-info', id: compound.details.id, params: {} }
  }

  // Skills
  if (compound.navigator === 'skills') {
    if (!compound.details) {
      return { type: 'view', name: 'skills', params: {} }
    }
    return { type: 'view', name: 'skill-info', id: compound.details.id, params: {} }
  }

  // Specs
  if (compound.navigator === 'specs') {
    if (!compound.details) {
      return { type: 'view', name: 'specs', params: {} }
    }
    return { type: 'view', name: 'spec-info', id: compound.details.id, params: {} }
  }

  // Automations
  if (compound.navigator === 'automations') {
    if (!compound.details) {
      return { type: 'view', name: 'automations', params: {} }
    }
    return { type: 'view', name: 'automation-info', id: compound.details.id, params: {} }
  }

  // Hooks
  if (compound.navigator === 'hooks') {
    if (!compound.details) {
      return { type: 'view', name: 'hooks', params: {} }
    }
    return { type: 'view', name: 'hook-info', id: compound.details.id, params: {} }
  }
  // Steering
  if (compound.navigator === 'steering') {
    if (!compound.details) {
      return { type: 'view', name: 'steering', params: {} }
    }
    return { type: 'view', name: 'steering-info', id: compound.details.id, params: {} }
  }

  // Projects
  if (compound.navigator === 'projects') {
    if (!compound.details) {
      return { type: 'view', name: 'projects', params: {} }
    }
    return { type: 'view', name: 'project-info', id: compound.details.id, params: {} }
  }

  // Workflows
  if (compound.navigator === 'workflows') {
    if (!compound.details) {
      return { type: 'view', name: 'workflows', params: {} }
    }
    return { type: 'view', name: 'workflow-run', id: compound.details.id, params: {} }
  }

  if (compound.navigator === 'allWork') return { type: 'view', name: 'all-work', params: {} }

  // Work items
  if (compound.navigator === 'workItems') {
    if (!compound.details) {
      return { type: 'view', name: 'work-items', params: {} }
    }
    return { type: 'view', name: 'work-item', id: compound.details.id, params: {} }
  }

  // Pages
  if (compound.navigator === 'pages') {
    if (!compound.details) {
      return { type: 'view', name: 'pages', params: {} }
    }
    return { type: 'view', name: 'page-info', id: compound.details.id, params: {} }
  }

  // Artifacts
  if (compound.navigator === 'artifacts') {
    if (!compound.details) {
      return { type: 'view', name: 'artifacts', params: {} }
    }
    return { type: 'view', name: 'artifact', id: compound.details.id, params: {} }
  }

  // Sessions
  if (compound.sessionFilter) {
    const filter = compound.sessionFilter
    if (compound.details) {
      return {
        type: 'view',
        name: 'session',
        id: compound.details.id,
        params: {
          filter: filter.kind,
          ...(filter.kind === 'state' ? { stateId: filter.stateId } : {}),
          ...(filter.kind === 'label' ? { labelId: filter.labelId } : {}),
          ...(filter.kind === 'view' ? { viewId: filter.viewId } : {}),
        },
      }
    }
    return {
      type: 'view',
      name: filter.kind,
      id: filter.kind === 'state' ? filter.stateId : (filter.kind === 'label' ? filter.labelId : (filter.kind === 'view' ? filter.viewId : undefined)),
      params: {},
    }
  }

  return { type: 'view', name: 'allSessions', params: {} }
}

// =============================================================================
// NavigationState Parsing (new unified system)
// =============================================================================

/**
 * Parse a route string directly to NavigationState (the unified state)
 *
 * This is the preferred way to parse routes - returns the unified state that
 * determines all 3 panels (sidebar, navigator, main content).
 *
 * Supports:
 * - Compound routes: allSessions, allSessions/session/abc, sources, sources/source/github, settings/shortcuts
 * - Right sidebar param: ?sidebar=files or ?sidebar=history
 *
 * Returns null for action routes (they don't map to a navigation state) and invalid routes.
 */
export function parseRouteToNavigationState(
  route: string,
  sidebarParam?: string
): NavigationState | null {
  // Parse compound routes
  if (isCompoundRoute(route)) {
    const compound = parseCompoundRoute(route)
    if (compound) {
      const state = convertCompoundToNavigationState(compound)
      // Add rightSidebar if param provided
      const rightSidebar = parseRightSidebarParam(sidebarParam)
      if (rightSidebar) {
        return { ...state, rightSidebar }
      }
      return state
    }
  }

  // Parse as route (may be action or view)
  const parsed = parseRoute(route)
  if (!parsed) return null

  // Actions don't map to navigation state
  if (parsed.type === 'action') return null

  // Convert view routes to NavigationState
  const state = convertParsedRouteToNavigationState(parsed)
  if (state) {
    // Add rightSidebar if param provided
    const rightSidebar = parseRightSidebarParam(sidebarParam)
    if (rightSidebar) {
      return { ...state, rightSidebar }
    }
  }
  return state
}

/** Hooks navigation state from a details id `{scope}/{hookId}` (no details when it is malformed). */
/** `{organisation}/{KEY}` of a work item route. */
function workItemDetails(id: string | undefined): { type: 'item'; organisation: string; key: string } | null {
  const [organisation, key] = id?.split('/') ?? []
  return organisation && key ? { type: 'item', organisation, key } : null
}

function hooksNavigationState(detailsId: string | undefined): NavigationState {
  const [scope, hookId] = (detailsId ?? '').split('/')
  if (scope && hookId && (HOOK_ROUTE_SCOPES as readonly string[]).includes(scope)) {
    return { navigator: 'hooks', details: { type: 'hook', scope: scope as HookScope, hookId } }
  }
  return { navigator: 'hooks', details: null }
}

/**
 * Convert a ParsedCompoundRoute to NavigationState
 */
function convertCompoundToNavigationState(compound: ParsedCompoundRoute): NavigationState {
  // Settings
  if (compound.navigator === 'settings') {
    if (!compound.details) {
      return { navigator: 'settings', subpage: null }
    }
    return { navigator: 'settings', subpage: compound.details.type as SettingsSubpage }
  }

  // Sources - include filter if present
  if (compound.navigator === 'sources') {
    if (!compound.details) {
      return {
        navigator: 'sources',
        filter: compound.sourceFilter,
        details: null,
      }
    }
    return {
      navigator: 'sources',
      filter: compound.sourceFilter,
      details: { type: 'source', sourceSlug: compound.details.id },
    }
  }

  // Skills
  if (compound.navigator === 'skills') {
    if (!compound.details) {
      return { navigator: 'skills', details: null }
    }
    return {
      navigator: 'skills',
      details: { type: 'skill', skillSlug: compound.details.id },
    }
  }

  // Specs
  if (compound.navigator === 'specs') {
    if (!compound.details) {
      return { navigator: 'specs', details: null }
    }
    return {
      navigator: 'specs',
      details: { type: 'spec', specName: compound.details.id },
    }
  }

  // Automations - include filter if present
  if (compound.navigator === 'automations') {
    if (!compound.details) {
      return {
        navigator: 'automations',
        filter: compound.automationFilter,
        details: null,
      }
    }
    return {
      navigator: 'automations',
      filter: compound.automationFilter,
      details: { type: 'automation', automationId: compound.details.id },
    }
  }

  // Hooks
  if (compound.navigator === 'hooks') {
    return hooksNavigationState(compound.details?.id)
  }
  // Steering
  if (compound.navigator === 'steering') {
    const ref = compound.details ? parseSteeringRouteId(compound.details.id) : null
    return { navigator: 'steering', details: ref ? { type: 'steering', ...ref } : null }
  }

  // Projects
  if (compound.navigator === 'projects') {
    if (!compound.details) {
      return { navigator: 'projects', details: null }
    }
    return {
      navigator: 'projects',
      details: { type: 'project', projectSlug: compound.details.id },
    }
  }

  // Workflows
  if (compound.navigator === 'workflows') {
    const [workflowSlug, runId] = compound.details?.id.split('/') ?? []
    if (!workflowSlug || !runId) {
      return { navigator: 'workflows', details: null }
    }
    return { navigator: 'workflows', details: { type: 'run', workflowSlug, runId } }
  }

  if (compound.navigator === 'allWork') return { navigator: 'allWork', details: null }

  // Work items
  if (compound.navigator === 'workItems') {
    return { navigator: 'workItems', details: workItemDetails(compound.details?.id) }
  }

  // Pages
  if (compound.navigator === 'pages') {
    if (!compound.details) {
      return { navigator: 'pages', details: null }
    }
    return {
      navigator: 'pages',
      details: { type: 'page', pageSlug: compound.details.id },
    }
  }

  // Artifacts
  if (compound.navigator === 'artifacts') {
    const details = compound.details ? parseArtifactRouteSegments(compound.details.id.split('/')) : null
    return { navigator: 'artifacts', details }
  }

  // Sessions
  const filter = compound.sessionFilter || { kind: 'allSessions' as const }
  if (compound.details) {
    return {
      navigator: 'sessions',
      filter,
      details: { type: 'session', sessionId: compound.details.id },
    }
  }
  return {
    navigator: 'sessions',
    filter,
    viewMode: compound.viewMode,
    details: null,
  }
}

/**
 * Convert a ParsedRoute (view type) to NavigationState
 */
function convertParsedRouteToNavigationState(parsed: ParsedRoute): NavigationState | null {
  // Only handle view routes (compound routes converted to view type)
  if (parsed.type !== 'view') {
    return null
  }

  switch (parsed.name) {
    case 'settings':
      return { navigator: 'settings', subpage: 'app' }
    case 'workspace':
      return { navigator: 'settings', subpage: 'workspace' }
    case 'permissions':
      return { navigator: 'settings', subpage: 'permissions' }
    case 'labels':
      return { navigator: 'settings', subpage: 'labels' }
    case 'shortcuts':
      return { navigator: 'settings', subpage: 'shortcuts' }
    case 'preferences':
      return { navigator: 'settings', subpage: 'preferences' }
    case 'sources':
      return { navigator: 'sources', details: null }
    case 'source-info':
      if (parsed.id) {
        return {
          navigator: 'sources',
          details: {
            type: 'source',
            sourceSlug: parsed.id,
          },
        }
      }
      return { navigator: 'sources', details: null }
    case 'skills':
      return { navigator: 'skills', details: null }
    case 'skill-info':
      if (parsed.id) {
        return {
          navigator: 'skills',
          details: {
            type: 'skill',
            skillSlug: parsed.id,
          },
        }
      }
      return { navigator: 'skills', details: null }
    case 'specs':
      return { navigator: 'specs', details: null }
    case 'spec-info':
      if (parsed.id) {
        return { navigator: 'specs', details: { type: 'spec', specName: parsed.id } }
      }
      return { navigator: 'specs', details: null }
    case 'automations':
      return { navigator: 'automations', details: null }
    case 'automation-info':
      if (parsed.id) {
        return {
          navigator: 'automations',
          details: {
            type: 'automation',
            automationId: parsed.id,
          },
        }
      }
      return { navigator: 'automations', details: null }
    case 'hooks':
      return { navigator: 'hooks', details: null }
    case 'hook-info':
      return hooksNavigationState(parsed.id)
    case 'steering':
      return { navigator: 'steering', details: null }
    case 'steering-info': {
      const ref = parsed.id ? parseSteeringRouteId(parsed.id) : null
      return { navigator: 'steering', details: ref ? { type: 'steering', ...ref } : null }
    }
    case 'projects':
      return { navigator: 'projects', details: null }
    case 'project-info':
      if (parsed.id) {
        return {
          navigator: 'projects',
          details: { type: 'project', projectSlug: parsed.id },
        }
      }
      return { navigator: 'projects', details: null }
    case 'workflows':
      return { navigator: 'workflows', details: null }
    case 'workflow-run': {
      const [workflowSlug, runId] = parsed.id?.split('/') ?? []
      if (workflowSlug && runId) {
        return { navigator: 'workflows', details: { type: 'run', workflowSlug, runId } }
      }
      return { navigator: 'workflows', details: null }
    }
    case 'all-work':
      return { navigator: 'allWork', details: null }
    case 'work-items':
      return { navigator: 'workItems', details: null }
    case 'work-item':
      return { navigator: 'workItems', details: workItemDetails(parsed.id) }
    case 'pages':
      // The Pages home is the Artifacts gallery now (ART-27 #260)
      return { navigator: 'artifacts', details: null }
    case 'page-info':
      if (parsed.id) {
        return {
          navigator: 'pages',
          details: { type: 'page', pageSlug: parsed.id },
        }
      }
      return { navigator: 'pages', details: null }
    case 'artifacts':
      return { navigator: 'artifacts', details: null }
    case 'artifact':
      return { navigator: 'artifacts', details: parsed.id ? parseArtifactRouteSegments(parsed.id.split('/')) : null }
    case 'session':
      if (parsed.id) {
        // Reconstruct filter from params
        const filterKind = (parsed.params.filter || 'allSessions') as SessionFilter['kind']
        let filter: SessionFilter
        if (filterKind === 'state' && parsed.params.stateId) {
          filter = { kind: 'state', stateId: parsed.params.stateId }
        } else if (filterKind === 'label' && parsed.params.labelId) {
          filter = { kind: 'label', labelId: parsed.params.labelId }
        } else if (filterKind === 'view' && parsed.params.viewId) {
          filter = { kind: 'view', viewId: parsed.params.viewId }
        } else {
          filter = { kind: filterKind as 'allSessions' | 'flagged' | 'archived' }
        }
        return {
          navigator: 'sessions',
          filter,
          details: { type: 'session', sessionId: parsed.id },
        }
      }
      return { navigator: 'sessions', filter: { kind: 'allSessions' }, details: null }
    case 'allSessions':
      return {
        navigator: 'sessions',
        filter: { kind: 'allSessions' },
        details: null,
      }
    case 'flagged':
      return {
        navigator: 'sessions',
        filter: { kind: 'flagged' },
        details: null,
      }
    case 'archived':
      return {
        navigator: 'sessions',
        filter: { kind: 'archived' },
        details: null,
      }
    case 'state':
      if (parsed.id) {
        return {
          navigator: 'sessions',
          filter: { kind: 'state', stateId: parsed.id },
          details: null,
        }
      }
      return { navigator: 'sessions', filter: { kind: 'allSessions' }, details: null }
    case 'label':
      if (parsed.id) {
        return {
          navigator: 'sessions',
          filter: { kind: 'label', labelId: parsed.id },
          details: null,
        }
      }
      return { navigator: 'sessions', filter: { kind: 'allSessions' }, details: null }
    case 'view':
      if (parsed.id) {
        return {
          navigator: 'sessions',
          filter: { kind: 'view', viewId: parsed.id },
          details: null,
        }
      }
      return { navigator: 'sessions', filter: { kind: 'allSessions' }, details: null }
    default:
      return null
  }
}

/**
 * Convert NavigationState to ParsedCompoundRoute
 */
function navigationStateToCompoundRoute(state: NavigationState): ParsedCompoundRoute {
  if (state.navigator === 'settings') {
    if (state.subpage === null) {
      return { navigator: 'settings', details: null }
    }
    return {
      navigator: 'settings',
      details: { type: state.subpage, id: state.subpage },
    }
  }

  if (state.navigator === 'sources') {
    return {
      navigator: 'sources',
      sourceFilter: state.filter ?? undefined,
      details: state.details ? { type: 'source', id: state.details.sourceSlug } : null,
    }
  }

  if (state.navigator === 'skills') {
    return {
      navigator: 'skills',
      details: state.details?.type === 'skill' ? { type: 'skill', id: state.details.skillSlug } : null,
    }
  }

  if (state.navigator === 'specs') {
    return {
      navigator: 'specs',
      details: state.details?.type === 'spec' ? { type: 'spec', id: state.details.specName } : null,
    }
  }

  if (state.navigator === 'automations') {
    return {
      navigator: 'automations',
      automationFilter: state.filter ?? undefined,
      details: state.details ? { type: 'automation', id: state.details.automationId } : null,
    }
  }

  if (state.navigator === 'hooks') {
    return {
      navigator: 'hooks',
      details: state.details ? { type: 'hook', id: `${state.details.scope}/${state.details.hookId}` } : null,
    }
  }
  if (state.navigator === 'steering') {
    return {
      navigator: 'steering',
      details: state.details ? { type: 'steering', id: `${state.details.scope}/${state.details.name}` } : null,
    }
  }

  if (state.navigator === 'projects') {
    return {
      navigator: 'projects',
      details: state.details ? { type: 'project', id: state.details.projectSlug } : null,
    }
  }

  if (state.navigator === 'workflows') {
    return {
      navigator: 'workflows',
      details: state.details ? { type: 'run', id: `${state.details.workflowSlug}/${state.details.runId}` } : null,
    }
  }

  if (state.navigator === 'allWork') return { navigator: 'allWork', details: null }

  if (state.navigator === 'workItems') {
    return {
      navigator: 'workItems',
      details: state.details ? { type: 'item', id: `${state.details.organisation}/${state.details.key}` } : null,
    }
  }

  if (state.navigator === 'pages') {
    return {
      navigator: 'pages',
      details: state.details ? { type: 'page', id: state.details.pageSlug } : null,
    }
  }

  if (state.navigator === 'artifacts') {
    return {
      navigator: 'artifacts',
      details: state.details
        ? { type: 'artifact', id: state.details.version ? `${state.details.artifactId}/v/${state.details.version}` : state.details.artifactId }
        : null,
    }
  }

  // Sessions
  return {
    navigator: 'sessions',
    sessionFilter: state.filter,
    viewMode: state.viewMode,
    details: state.details ? { type: 'session', id: state.details.sessionId } : null,
  }
}

/**
 * Build a route string from NavigationState
 */
export function buildRouteFromNavigationState(state: NavigationState): string {
  return buildCompoundRoute(navigationStateToCompoundRoute(state))
}

// =============================================================================
// Right Sidebar Param Parsing
// =============================================================================

/**
 * Parse right sidebar param from URL query string
 *
 * Examples:
 *   'history' -> { type: 'history' }
 *   'files' -> { type: 'files' }
 *   'files/src/main.ts' -> { type: 'files', path: 'src/main.ts' }
 *   'none' -> { type: 'none' }
 */
export function parseRightSidebarParam(sidebarStr?: string): RightSidebarPanel | undefined {
  if (!sidebarStr) return undefined

  if (sidebarStr === 'history') {
    return { type: 'history' }
  }
  if (sidebarStr.startsWith('files')) {
    const path = sidebarStr.substring(6) // Remove 'files/' prefix
    return { type: 'files', path: path || undefined }
  }
  if (sidebarStr === 'none') {
    return { type: 'none' }
  }

  return undefined
}

/**
 * Build right sidebar param for URL query string
 *
 * Returns undefined for 'none' type (omit from URL to keep URLs clean)
 */
export function buildRightSidebarParam(panel?: RightSidebarPanel): string | undefined {
  if (!panel || panel.type === 'none') return undefined

  switch (panel.type) {
    case 'history':
      return 'history'
    case 'files':
      return panel.path ? `files/${panel.path}` : 'files'
    default:
      return undefined
  }
}
