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
  | 'bring-your-setup'
  | 'preferences'
  | 'automations'
  | 'sharing'
  // Nexgile Cloud's screens (OPS-09): the web app opens these on the docs site
  | 'cloud-getting-started'
  | 'cloud-workspaces'
  | 'cloud-repositories'
  | 'cloud-ai-connections'
  | 'cloud-admin'
  | 'cloud-notifications'
  | 'cloud-billing'
  | 'cloud-sso'
  | 'cloud-api'
  | 'cloud-help'
  // Nexgile Specs' screens (OPS-09)
  | 'specs-getting-started'
  | 'specs-places'
  | 'specs-editing'
  | 'specs-approvals'
  | 'specs-work-items'
  | 'specs-agents'
  | 'specs-knowledge'
  | 'specs-sharing'
  | 'specs-mcp'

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
      'Control how much autonomy your agent has. Plan is read-only, Manual asks before changes, Edit automatically accepts file edits in your folders, Auto has a reviewer model check each action, and Bypass permissions runs without asking.',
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
  'bring-your-setup': {
    path: '/bring-your-setup',
    title: 'Bring your setup',
    summary:
      'Take over the rules, commands, agents, skills, hooks, sources, permissions and keys of the keyboard that you have in other tools. You see what becomes what before anything is written.',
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
  'cloud-getting-started': {
    path: '/cloud-getting-started',
    title: 'Getting started with Cloud',
    summary:
      'From a new account to a first finished task: accept the terms, install the GitHub App, create a workspace, add your AI key and start a task.',
  },
  'cloud-workspaces': {
    path: '/cloud-workspaces',
    title: 'Cloud workspaces',
    summary:
      'A workspace is a computer in the cloud with your repositories checked out, where the agent works. It stops when nobody uses it and wakes when you open it.',
  },
  'cloud-repositories': {
    path: '/cloud-repositories',
    title: 'Repositories in Cloud',
    summary:
      'Workspaces reach your GitHub repositories through the Nexgile GitHub App. A repository is trusted before the agent runs anything from it.',
  },
  'cloud-ai-connections': {
    path: '/cloud-ai-connections',
    title: 'AI connections in Cloud',
    summary:
      'Each workspace calls an AI provider with its own key, kept encrypted on the workspace. Owners and admins can also share the organisation\'s keys.',
  },
  'cloud-admin': {
    path: '/cloud-admin',
    title: 'Running an organisation',
    summary:
      'Roles, invitations, secrets for workspaces, usage, the audit log, and exporting or deleting the organisation\'s data.',
  },
  'cloud-notifications': {
    path: '/cloud-notifications#choosing-what-reaches-you',
    title: 'Notifications',
    summary:
      'Choose which events reach you in the app and by email, for all your organisations or one of them, and turn on browser notifications.',
  },
  'cloud-billing': {
    path: '/cloud-billing',
    title: 'Plans and billing',
    summary:
      'Your plan sets the organisation\'s limits, shown on Usage and plan. Once billing is turned on, owners change the plan and see invoices on Billing.',
  },
  'cloud-sso': {
    path: '/cloud-sso',
    title: 'Single sign-on',
    summary:
      'Let your company\'s people sign in with your own identity provider: verify your domain, add the provider, then require it.',
  },
  'cloud-api': {
    path: '/cloud-api',
    title: 'The Cloud API',
    summary:
      'Scripts and CI jobs call the Nexgile API with a personal or service token. A token belongs to one organisation, has scopes and always expires.',
  },
  'cloud-help': {
    path: '/cloud-help',
    title: 'Get help with Cloud',
    summary:
      'How to reach support, when we answer, where the service status is, and what to send so we can help quickly.',
  },
  'specs-getting-started': {
    path: '/specs-getting-started',
    title: 'Getting started with Specs',
    summary:
      'Create a project, add its people and a repository, then create a specification and write its first requirements.',
  },
  'specs-places': {
    path: '/specs-places',
    title: 'Where everything is in Specs',
    summary:
      'Every page of a project\'s menu, every tool and every tab of its settings: what it is for, who has it and its address.',
  },
  'specs-editing': {
    path: '/specs-editing',
    title: 'Editing specs',
    summary:
      'Write documents together, suggest changes for others to accept, comment, go back to an earlier version, and print or download.',
  },
  'specs-approvals': {
    path: '/specs-approvals',
    title: 'Approvals in Specs',
    summary:
      'Each step of a specification is approved before the next one starts. The approval settings say who may approve and how many approvals a step needs.',
  },
  'specs-work-items': {
    path: '/specs-work-items',
    title: 'Work items in Specs',
    summary:
      'The tasks of a specification become work items to plan on the board, in the list and on the roadmap. Pull requests that name an item move it, and an agent can build it.',
  },
  'specs-agents': {
    path: '/specs-agents',
    title: 'The agent in Specs',
    summary:
      'The agent answers questions, writes and checks documents, and compares them with the code. What it writes waits for a person to accept it.',
  },
  'specs-knowledge': {
    path: '/specs-knowledge',
    title: 'Knowledge, feedback and tests in Specs',
    summary:
      'Keep handbooks, meetings and other sources where the agent finds them, collect what users say, and keep test cases, test runs and bugs.',
  },
  'specs-sharing': {
    path: '/specs-sharing',
    title: 'Guests, sharing and files',
    summary:
      'Show a document or a design to somebody outside of the project, publish it for everybody, or hand over a file.',
  },
  'specs-mcp': {
    path: '/specs-mcp',
    title: 'Connect a coding agent',
    summary:
      'Coding agents such as Claude Code and Cursor read your work items and spec documents through MCP, as you, and report their progress there.',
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
