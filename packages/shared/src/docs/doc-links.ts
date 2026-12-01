/**
 * Documentation links and summaries for contextual help throughout the UI.
 * Summaries provide quick context; "Learn more" opens the full docs.
 *
 * Every page is a Markdown file bundled with the app in
 * packages/agent-resources/resources/docs/ and synced to ~/.nexgile-opencode/docs/ on launch, so
 * the docs work offline. Doc URLs use the Nexgile docs site
 * (`<site>/docs/<page>#<anchor>`, built from the same files by
 * scripts/build-nexgile-site.ts); the desktop app intercepts them and opens the
 * bundled page in-app (see parseDocUrl).
 */

import { getNexgileDocsUrl } from '../nexgile-services.ts'

export type DocFeature =
  | 'sources'
  | 'sources-api'
  | 'sources-mcp'
  | 'sources-local'
  | 'skills'
  | 'statuses'
  | 'permissions'
  | 'labels'
  | 'workspaces'
  | 'themes'
  | 'app-settings'
  | 'preferences'
  | 'automations'
  | 'sharing'

export interface DocInfo {
  /** Page path relative to the docs root: `/<page>` or `/<page>#<anchor>`. `<page>.md` is the bundled file. */
  path: string
  /** Display title for the help popover */
  title: string
  /** 1-2 sentence summary for quick context */
  summary: string
}

export const DOCS: Record<DocFeature, DocInfo> = {
  sources: {
    path: '/sources',
    title: 'Sources',
    summary:
      'Connect external data like MCP servers, REST APIs, and local filesystems. Sources give your agent tools to access services like GitHub, Linear, or your Obsidian vault.',
  },
  'sources-api': {
    path: '/sources#api-sources',
    title: 'APIs',
    summary:
      'Connect to any REST API with flexible authentication. Make HTTP requests to external services directly from your conversations.',
  },
  'sources-mcp': {
    path: '/sources#mcp-sources',
    title: 'MCP Servers',
    summary:
      'Connect to Model Context Protocol servers for rich tool integrations. MCP servers provide structured access to services like GitHub, Linear, and Notion.',
  },
  'sources-local': {
    path: '/sources#local-sources',
    title: 'Local Folders',
    summary:
      'Give your agent access to local directories like Obsidian vaults, code repositories, or data folders on your machine.',
  },
  skills: {
    path: '/skills',
    title: 'Skills',
    summary:
      'Reusable instruction sets that teach your agent specialized behaviors. Create a SKILL.md file and invoke it with @mention in your messages.',
  },
  statuses: {
    path: '/statuses',
    title: 'Statuses',
    summary:
      'Organize conversations into workflow states like Todo, In Progress, and Done. Open statuses appear in your inbox; closed ones move to the archive.',
  },
  permissions: {
    path: '/permissions',
    title: 'Permissions',
    summary:
      'Control how much autonomy your agent has. Explore is read-only, Ask to Edit prompts before changes, Guarded screens risky actions, and Execute runs without prompts.',
  },
  labels: {
    path: '/labels',
    title: 'Labels',
    summary:
      'Tag sessions with colored labels for organization and filtering. Labels support hierarchical nesting, typed values, and auto-apply rules that extract data from messages using regex patterns.',
  },
  workspaces: {
    path: '/workspaces',
    title: 'Workspaces',
    summary:
      'Separate configurations for different contexts like personal projects or work. Each workspace has its own sources, skills, statuses, and session history.',
  },
  themes: {
    path: '/themes',
    title: 'Themes',
    summary:
      'Customize the visual appearance with a 6-color system. Override specific colors in theme.json or install preset themes for complete visual styles.',
  },
  'app-settings': {
    path: '/app-settings',
    title: 'App Settings',
    summary:
      'Configure global app settings like your default model, authentication method, and workspace list. Settings are stored in ~/.nexgile-opencode/config.json.',
  },
  preferences: {
    path: '/app-settings#preferences',
    title: 'Preferences',
    summary:
      'Personal preferences like your name, timezone, and language that help the agent personalize responses. Stored in ~/.nexgile-opencode/preferences.json.',
  },
  automations: {
    path: '/automations',
    title: 'Automations',
    summary:
      'Automate actions when events occur — run commands on schedules, react to label changes, or trigger prompts. Configured in automations.json.',
  },
  sharing: {
    path: '/sharing',
    title: 'Sharing and export',
    summary:
      'Export a chat or a page to Markdown, HTML or PDF and send the file. Nexgile Code keeps your work on your computer and uploads nothing.',
  },
}

/** Bundled page opened by the Help menu. */
export const DOCS_INDEX_PAGE = 'index'

/** The install guide: supported systems, installing, updates, removing the app and its data (DSK-09). */
export const INSTALLING_PAGE = 'installing'

/** How to report a problem, with Export Logs and the support and security contacts (DSK-09, Help > Get Help). */
export const GET_HELP_PAGE = 'get-help'

/**
 * Get the full documentation URL for a feature
 */
export function getDocUrl(feature: DocFeature): string {
  return `${getNexgileDocsUrl()}${DOCS[feature].path}`
}

/** URL of the docs home page. */
export function getDocsIndexUrl(): string {
  return getDocPageUrl(DOCS_INDEX_PAGE)
}

/** URL of one docs page by its name (`installing`, `get-help`); the desktop app opens the bundled page in-app. */
export function getDocPageUrl(page: string): string {
  return `${getNexgileDocsUrl()}/${page}`
}

/** A page of the bundled docs: `<file>` in ~/.nexgile-opencode/docs/, with an optional heading anchor. */
export interface DocTarget {
  /** File name in the docs folder, e.g. `sources.md` */
  file: string
  /** Heading slug without `#`, e.g. `mcp-sources` */
  anchor?: string
}

/** The bundled file and anchor a feature's docs live in. */
export function getDocTarget(feature: DocFeature): DocTarget {
  return docPathToTarget(DOCS[feature].path)
}

function docPathToTarget(path: string): DocTarget {
  const [pagePart, anchor] = path.replace(/^\/+/, '').split('#', 2)
  const page = (pagePart || DOCS_INDEX_PAGE).replace(/\/+$/, '').replace(/\.(md|html)$/, '') || DOCS_INDEX_PAGE
  return anchor ? { file: `${page}.md`, anchor } : { file: `${page}.md` }
}

/**
 * Map a Nexgile docs URL to the bundled page it shows, or null for any other URL.
 * Only single-segment page names are accepted, so a URL can never point outside the docs folder.
 */
export function parseDocUrl(url: string, docsBaseUrl: string = getNexgileDocsUrl()): DocTarget | null {
  let parsed: URL
  let base: URL
  try {
    parsed = new URL(url)
    base = new URL(docsBaseUrl)
  } catch {
    return null
  }
  if (parsed.origin !== base.origin) return null
  const basePath = base.pathname.replace(/\/+$/, '')
  const path = parsed.pathname
  if (path !== basePath && path !== `${basePath}/` && !path.startsWith(`${basePath}/`)) return null
  const rest = path.slice(basePath.length).replace(/^\/+|\/+$/g, '')
  if (rest && !/^[a-z0-9][a-z0-9-]*(\.(md|html))?$/i.test(rest)) return null
  const anchor = parsed.hash.replace(/^#/, '')
  return docPathToTarget(anchor ? `/${rest}#${anchor}` : `/${rest}`)
}

/**
 * Get the doc info (title, summary, path) for a feature
 */
export function getDocInfo(feature: DocFeature): DocInfo {
  return DOCS[feature]
}
