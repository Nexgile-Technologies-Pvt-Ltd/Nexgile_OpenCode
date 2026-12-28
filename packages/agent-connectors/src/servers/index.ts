/**
 * Well-known MCP servers (CNX-11, #2019), for the page "Add an MCP server": the address of each, how it signs in and what it is for. A line here
 * is no promise and gives no right: an administrator looks at the server first, and chooses what of it may be used.
 *
 * Each address was read on the page of its vendor (`docs`) and answered on 28 December 2026. docs/agents/mcp.md says how to add one.
 */

/** `none`: open to everybody. `key`: a key or a token that somebody makes there. `program`: the program itself (OAuth). `person`: each person with their own account (OAuth). */
export type ServerSignIn = 'none' | 'key' | 'program' | 'person'
export const SERVER_GROUPS = ['files', 'code', 'work', 'data', 'knowledge', 'customers', 'money', 'talk', 'design'] as const
export type ServerGroup = (typeof SERVER_GROUPS)[number]

export interface WellKnownServer {
  id: string
  name: string
  group: ServerGroup
  address: string
  /** The usual one first. */
  signIn: readonly [ServerSignIn, ...ServerSignIn[]]
  /** The service takes no program that makes itself known. Somebody makes a client there first, and types its number and its secret. */
  clientByHand?: true
  about: { en: string; de: string }
  /** The page of the vendor about it. */
  docs: string
}

export const WELL_KNOWN_SERVERS: readonly WellKnownServer[] = [
  {
    id: 'box', name: 'Box', group: 'files', address: 'https://mcp.box.com', signIn: ['person'], clientByHand: true,
    about: { en: 'Find, read and store files', de: 'Dateien finden, lesen und ablegen' }, docs: 'https://developer.box.com/guides/box-mcp/setup',
  },
  {
    id: 'dropbox', name: 'Dropbox', group: 'files', address: 'https://mcp.dropbox.com/mcp', signIn: ['person'],
    about: { en: 'Find, read and share files', de: 'Dateien finden, lesen und teilen' }, docs: 'https://help.dropbox.com/integrations/connect-dropbox-mcp-server',
  },
  {
    id: 'github', name: 'GitHub', group: 'code', address: 'https://api.githubcopilot.com/mcp/', signIn: ['key', 'person'], clientByHand: true,
    about: { en: 'Code, issues and changes of code', de: 'Code, Aufgaben und Änderungen am Code' }, docs: 'https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/set-up-the-github-mcp-server',
  },
  {
    id: 'gitlab', name: 'GitLab', group: 'code', address: 'https://gitlab.com/api/v4/mcp', signIn: ['person', 'key'],
    about: { en: 'Code, issues and changes of code', de: 'Code, Aufgaben und Änderungen am Code' }, docs: 'https://docs.gitlab.com/user/model_context_protocol/mcp_server/',
  },
  {
    id: 'atlassian', name: 'Jira & Confluence', group: 'work', address: 'https://mcp.atlassian.com/v2/mcp', signIn: ['person', 'key'],
    about: { en: 'Tasks in Jira, pages in Confluence', de: 'Aufgaben in Jira, Seiten in Confluence' }, docs: 'https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/',
  },
  {
    id: 'linear', name: 'Linear', group: 'work', address: 'https://mcp.linear.app/mcp', signIn: ['key', 'person'],
    about: { en: 'Tasks and projects of a team', de: 'Aufgaben und Projekte eines Teams' }, docs: 'https://linear.app/docs/mcp',
  },
  {
    id: 'asana', name: 'Asana', group: 'work', address: 'https://mcp.asana.com/v2/mcp', signIn: ['person'], clientByHand: true,
    about: { en: 'Tasks and projects of a team', de: 'Aufgaben und Projekte eines Teams' }, docs: 'https://developers.asana.com/docs/using-asanas-mcp-server',
  },
  {
    id: 'monday', name: 'monday.com', group: 'work', address: 'https://mcp.monday.com/mcp', signIn: ['person', 'key'],
    about: { en: 'Boards, items and their updates', de: 'Boards, Einträge und ihr Verlauf' }, docs: 'https://developer.monday.com/api-reference/docs/integrate-with-monday-mcp',
  },
  {
    id: 'clickup', name: 'ClickUp', group: 'work', address: 'https://mcp.clickup.com/mcp', signIn: ['person'],
    about: { en: 'Tasks, lists and documents', de: 'Aufgaben, Listen und Dokumente' }, docs: 'https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server',
  },
  {
    id: 'sentry', name: 'Sentry', group: 'work', address: 'https://mcp.sentry.dev/mcp', signIn: ['person'],
    about: { en: 'Errors of programs, and where they come from', de: 'Fehler in Programmen und ihre Ursache' }, docs: 'https://docs.sentry.io/product/sentry-mcp/',
  },
  {
    id: 'supabase', name: 'Supabase', group: 'data', address: 'https://mcp.supabase.com/mcp', signIn: ['person', 'key'],
    about: { en: 'Databases and what belongs to them', de: 'Datenbanken und was dazugehört' }, docs: 'https://supabase.com/docs/guides/getting-started/mcp',
  },
  {
    id: 'neon', name: 'Neon', group: 'data', address: 'https://mcp.neon.tech/mcp', signIn: ['key', 'person'],
    about: { en: 'Databases: tables and questions to them', de: 'Datenbanken: Tabellen und Abfragen' }, docs: 'https://neon.com/docs/ai/neon-mcp-server',
  },
  {
    id: 'airtable', name: 'Airtable', group: 'data', address: 'https://mcp.airtable.com/mcp', signIn: ['key', 'person'],
    about: { en: 'Tables, and the entries in them', de: 'Tabellen und ihre Einträge' }, docs: 'https://support.airtable.com/docs/using-the-airtable-mcp-server',
  },
  {
    id: 'notion', name: 'Notion', group: 'knowledge', address: 'https://mcp.notion.com/mcp', signIn: ['person'],
    about: { en: 'Pages and tables of a team', de: 'Seiten und Tabellen eines Teams' }, docs: 'https://developers.notion.com/docs/get-started-with-mcp',
  },
  {
    id: 'microsoft-learn', name: 'Microsoft Learn', group: 'knowledge', address: 'https://learn.microsoft.com/api/mcp', signIn: ['none'],
    about: { en: 'The documents of Microsoft for its products', de: 'Die Dokumentation von Microsoft zu seinen Produkten' }, docs: 'https://learn.microsoft.com/en-us/training/support/mcp',
  },
  {
    id: 'aws-knowledge', name: 'AWS Knowledge', group: 'knowledge', address: 'https://knowledge-mcp.global.api.aws', signIn: ['none'],
    about: { en: 'The documents of Amazon Web Services', de: 'Die Dokumentation von Amazon Web Services' }, docs: 'https://awslabs.github.io/mcp/servers/aws-knowledge-mcp-server',
  },
  {
    id: 'cloudflare-docs', name: 'Cloudflare Docs', group: 'knowledge', address: 'https://docs.mcp.cloudflare.com/mcp', signIn: ['none'],
    about: { en: 'The documents of Cloudflare', de: 'Die Dokumentation von Cloudflare' }, docs: 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/',
  },
  {
    id: 'hubspot', name: 'HubSpot', group: 'customers', address: 'https://mcp.hubspot.com', signIn: ['person'], clientByHand: true,
    about: { en: 'Contacts, companies and deals', de: 'Kontakte, Firmen und Geschäfte' }, docs: 'https://developers.hubspot.com/mcp',
  },
  {
    id: 'intercom', name: 'Intercom', group: 'customers', address: 'https://mcp.intercom.com/mcp', signIn: ['key', 'person'],
    about: { en: 'Conversations with customers', de: 'Gespräche mit Kunden' }, docs: 'https://developers.intercom.com/docs/guides/mcp',
  },
  {
    id: 'stripe', name: 'Stripe', group: 'money', address: 'https://mcp.stripe.com', signIn: ['key', 'person'],
    about: { en: 'Payments, invoices and customers', de: 'Zahlungen, Rechnungen und Kunden' }, docs: 'https://docs.stripe.com/mcp',
  },
  {
    id: 'slack', name: 'Slack', group: 'talk', address: 'https://mcp.slack.com/mcp', signIn: ['person'], clientByHand: true,
    about: { en: 'Messages, channels and canvases', de: 'Nachrichten, Kanäle und Canvas-Seiten' }, docs: 'https://docs.slack.dev/ai/slack-mcp-server/',
  },
  {
    id: 'canva', name: 'Canva', group: 'design', address: 'https://mcp.canva.com/mcp', signIn: ['person'],
    about: { en: 'Pictures, slides and other designs', de: 'Bilder, Folien und andere Entwürfe' }, docs: 'https://www.canva.dev/docs/mcp/',
  },
  {
    id: 'miro', name: 'Miro', group: 'design', address: 'https://mcp.miro.com/', signIn: ['person'],
    about: { en: 'Boards on which a team draws and plans', de: 'Tafeln, auf denen ein Team zeichnet und plant' }, docs: 'https://developers.miro.com/docs/miro-mcp',
  },
  {
    id: 'webflow', name: 'Webflow', group: 'design', address: 'https://mcp.webflow.com/mcp', signIn: ['person'],
    about: { en: 'Websites and their contents', de: 'Websites und ihre Inhalte' }, docs: 'https://developers.webflow.com/mcp/reference/overview',
  },
]

const plain = (address: string): string => {
  const { origin, pathname } = new URL(address)
  return `${origin}${pathname.replace(/\/+$/, '')}`
}
const BY_ADDRESS = new Map(WELL_KNOWN_SERVERS.map((server) => [plain(server.address), server]))

/** The entry with this address, or null. What stands behind "?", such as the number of a project, does not make it another server. */
export const wellKnownAt = (address: string): WellKnownServer | null => (URL.canParse(address) ? (BY_ADDRESS.get(plain(address)) ?? null) : null)
