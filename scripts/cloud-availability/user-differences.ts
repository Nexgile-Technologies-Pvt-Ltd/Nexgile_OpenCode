/**
 * OPS-09 step 2: the user help page `cloud-differences.md` ("What Cloud does not do yet"), generated from RUN-10's cloud
 * channel table (`packages/protocol/src/cloud-availability.ts`) so it cannot drift from what the runner enforces.
 *
 * Every channel the cloud does not offer (`host: 'none'`) or has only planned (`status: 'planned'`) belongs to exactly
 * one group below, matched by its channel name or else by its area (its `RPC_CHANNELS` namespace). A group says, in the
 * words of the help pages, what a person misses and what to do instead; the page lists each group that still has a
 * channel, so a feature that comes to the cloud leaves the page by itself. A channel no group covers stops the
 * render, so a new desktop-only channel gets its words before the page can be written again.
 *
 *   bun run scripts/cloud-availability/render-docs.ts --user           write the page (or `--user <file>`)
 *   bun run scripts/cloud-availability/render-docs.ts --user --check   exit 1 when it is out of date
 *
 * scripts/__tests__/cloud-differences-doc.test.ts fails when the committed page differs.
 */
import { join } from 'node:path'
import type { CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'

/** The bundled help page this module writes. */
export const USER_DOC_PATH = join(import.meta.dir, '..', '..', 'packages', 'agent-resources', 'resources', 'docs', 'cloud-differences.md')

export interface UserDifference {
  /** What the desktop app does, in the help pages' words. */
  what: string
  /** Why Cloud does not, and what to do instead. Flat `<page>.md` links only (the docs site rewrites those). */
  instead: string
  /** Channel names (`area:name`) or areas (`RPC_CHANNELS` namespaces) this group covers. A channel name wins. */
  match: readonly string[]
  /** Channels no person meets (internal, deprecated or never called): covered, never listed. */
  hidden?: true
}

export const USER_DIFFERENCES: readonly UserDifference[] = [
  {
    what: 'Sending a session from the desktop app to a cloud workspace, or back',
    instead: 'Once it is turned on for your organisation, **Go on in the cloud** in the menu of a chat of the desktop app sends it, with its branch and its open changes ([Workspaces](./cloud-workspaces.md#sending-a-chat-from-the-desktop-app)). **Go on on my computer** in the menu of a cloud chat brings it to the desktop app, and back into the chat that it came from.',
    match: ['chatToCloud', 'chatToComputer', 'transfer', 'sessions:exportRemoteTransfer', 'sessions:importRemoteTransfer'],
  },
  {
    what: 'Letting your chats in the cloud use a folder of your computer (**Settings → Account → Nexgile Cloud**)',
    instead: 'You allow it in the desktop app of that computer. The web app lists your computers under **Own computers**, with **Stop** ([Your own computer](./cloud-workspaces.md#a-folder-of-your-own-computer)).',
    match: ['localFolders'],
  },
  {
    what: 'Reading the setup of other tools in your home folder (**Settings → Bring your setup**)',
    instead: 'A cloud workspace cannot read your computer: you pick the folders, or a file that `nexgile setup --out` wrote. Keys stay on your computer ([Bring your setup](./bring-your-setup.md#into-a-cloud-workspace)).',
    match: ['setupImport:collectHome'],
  },
  {
    what: 'The chats and threads of your computer in the list **All work**',
    instead: 'The web app lists the chats and threads of all your cloud workspaces. Those of your computer are in the list of the desktop app, together with the ones of the cloud.',
    match: ['allWork'],
  },
  {
    what: 'Updating the app, choosing an update channel or an older version, and release notes',
    instead: 'Cloud is updated for you: there is nothing to install.',
    match: ['update', 'releaseNotes'],
  },
  {
    what: 'The app\'s menus, windows, zoom, developer tools and its badge in the dock or taskbar',
    instead: 'Your browser\'s own tabs, menus and zoom do this. The app\'s keyboard shortcuts work in the page.',
    match: ['menu', 'window', 'badge'],
  },
  {
    what: 'Keeping your computer awake, and running in the background',
    instead: 'The work runs in the cloud, so it goes on when your computer sleeps or the tab is closed ([Workspaces](./cloud-workspaces.md)).',
    match: ['power', 'background'],
  },
  {
    what: 'Exporting the app\'s logs, and opening their folder',
    instead: 'Cloud keeps its own logs. Support finds what they need from the reference shown with an error ([Get help with Cloud](./cloud-help.md)).',
    match: ['output:getLogsInfo', 'output:exportLogs', 'output:openLogsFolder'],
  },
  {
    what: 'Links that open the app (`nexgilecode://`), and a thread\'s wake link for scripts',
    instead: 'They open the desktop app on your computer. In Cloud, copy the page\'s address: it opens the same screen for anyone who can open the workspace.',
    match: ['threads:getWakeLink'],
  },
  {
    what: 'Opening a thread\'s recording in the trace viewer',
    instead: 'The viewer runs on your computer. The recording\'s video still plays in Cloud.',
    match: ['threads:openTrace'],
  },
  {
    what: 'Opening a file or folder in an editor or file manager on your computer',
    instead: 'The files are on the workspace, in the cloud. Open them in the workspace\'s own file screens, or download them.',
    match: ['skills:openEditor', 'skills:openFinder', 'specs:openEditor', 'specs:openFinder', 'plugins:openFolder'],
  },
  {
    what: 'Changing keyboard shortcuts and the editor\'s settings file',
    instead: 'Cloud uses the standard shortcuts and editor settings.',
    match: ['keybindings', 'editorSettings'],
  },
  {
    what: 'VS Code extensions, and importing settings from VS Code',
    instead: 'Extensions run in the desktop app, on your computer.',
    match: ['extensions', 'vscodeImport'],
  },
  {
    what: 'Syncing with Claude Code\'s settings on your computer',
    instead: 'It reads files on your computer, which Cloud cannot reach.',
    match: ['claudeCodeSync'],
  },
  {
    what: 'Office add-ins for Word, Excel and PowerPoint',
    instead: 'They connect to the desktop app on your computer.',
    match: ['office'],
  },
  {
    what: 'Using your own Chrome, and importing its profiles or cookies',
    instead: 'Each workspace has a browser of its own, in the cloud. It cannot reach the browser on your computer.',
    match: ['chromeBrowser', 'browserCookies'],
  },
  {
    what: 'Git Bash on Windows',
    instead: 'Workspaces run Linux, with Git and a shell built in. Where your organisation connected a Windows machine of its own, a workspace there uses its Git Bash.',
    match: ['gitbash'],
  },
  {
    what: 'A network proxy',
    instead: 'Workspaces reach the internet through the cloud\'s own gateway. Owners and admins choose the hosts it may reach in **Settings > Network access** ([Security](./cloud-security.md)).',
    match: ['settings:getNetworkProxy', 'settings:setNetworkProxy'],
  },
  {
    what: 'Nexgile Assist\'s Rewrite and Translate',
    instead: 'Nexgile Assist is a helper for macOS that works with the desktop app.',
    match: ['sessions:runUtilityCompletion'],
  },
  {
    what: 'Adding workspaces from inside the app',
    instead: 'In Cloud, each workspace is made on **Agents > New workspace** ([Workspaces](./cloud-workspaces.md)).',
    match: ['server:createWorkspace', 'workspaces:create', 'workspaces:checkSlug'],
  },
  {
    what: '**Reset**, which deletes the app\'s data on your computer',
    instead: 'In Cloud, delete a workspace on **Agents**, and sign out from the organisation menu.',
    match: ['auth'],
  },
  {
    what: 'The Nexgile account screen of the desktop app',
    instead: 'In Cloud you sign in on the web page, and your account is under **Account settings**.',
    match: ['account'],
  },
  {
    what: 'The desktop app\'s audit record screen',
    instead: 'Owners and admins read and export the organisation\'s audit log on **Settings > Audit log** ([Organisations](./cloud-admin.md)).',
    match: ['audit'],
  },
  {
    what: '**Install for me** under a Skills Library in **Settings > Skills**, which loads an organisation\'s skill in your desktop apps',
    instead: 'In Cloud, open the skill on your organisation\'s **Skills library** page in **Specs** and install it in a workspace, or for your desktop apps ([Skills](./skills.md)).',
    match: ['skills:libraryCatalog', 'skills:libraryInstallForMe'],
  },
  {
    what: 'The desktop app\'s feedback form',
    instead: 'Write to us as [Get help with Cloud](./cloud-help.md) says.',
    match: ['feedback'],
  },
  {
    what: 'Signing the desktop app in to Nexgile Cloud, and its **Work items** view, which runs an item in a project on your computer',
    instead: 'In Cloud you are already signed in: your work items are in **Specs**, under **My work**.',
    match: ['cloudSpecs', 'cloudAccount', 'workItems'],
  },
  {
    what: 'Opening these help pages in an app window',
    instead: 'Read them on the docs site, at code.nexgile.com/docs.',
    match: ['docs'],
  },
  {
    // No person meets these: internal, deprecated or never called by a screen
    what: 'Internal',
    instead: '',
    match: ['server:statusChanged', 'output:appended', 'file:grantHtmlPreviewFolder', 'onboarding', 'sources:startOAuth', 'terminalProgram'],
    hidden: true,
  },
]

/** The channels the cloud does not offer, or offers only later. */
export function missingChannels(table: Readonly<Record<string, CloudChannelEntry>>): string[] {
  return Object.entries(table).filter(([, e]) => e.host === 'none' || e.status === 'planned').map(([c]) => c)
}

/** The group of a channel: the one naming it, else the one naming its area; and what is wrong with the groups. */
export function groupChannels(
  table: Readonly<Record<string, CloudChannelEntry>>,
  areaOf: (channel: string) => string | undefined,
  groups: readonly UserDifference[] = USER_DIFFERENCES,
): { byGroup: Map<UserDifference, string[]>; problems: string[] } {
  const byGroup = new Map<UserDifference, string[]>()
  const problems: string[] = []
  for (const channel of missingChannels(table)) {
    const byName = groups.filter((g) => g.match.includes(channel))
    const area = areaOf(channel)
    const candidates = byName.length > 0 ? byName : groups.filter((g) => area !== undefined && g.match.includes(area))
    if (candidates.length !== 1) {
      problems.push(candidates.length === 0
        ? `${channel} (area ${area ?? 'unknown'}) is not offered in the cloud, and no group of USER_DIFFERENCES covers it: add its words`
        : `${channel} is covered by ${candidates.length} groups of USER_DIFFERENCES`)
      continue
    }
    byGroup.set(candidates[0]!, [...(byGroup.get(candidates[0]!) ?? []), channel])
  }
  return { byGroup, problems }
}

/** A map from channel name to its area, from `RPC_CHANNELS`. */
export function areaIndex(namespaces: Readonly<Record<string, Readonly<Record<string, string>>>>): (channel: string) => string | undefined {
  const areas = new Map<string, string>()
  for (const [namespace, group] of Object.entries(namespaces)) for (const channel of Object.values(group)) if (typeof channel === 'string') areas.set(channel, namespace)
  return (channel) => areas.get(channel)
}

/** The page. Throws when a missing channel has no group, or more than one. */
export function renderCloudDifferences(
  table: Readonly<Record<string, CloudChannelEntry>>,
  namespaces: Readonly<Record<string, Readonly<Record<string, string>>>>,
  groups: readonly UserDifference[] = USER_DIFFERENCES,
): string {
  const { byGroup, problems } = groupChannels(table, areaIndex(namespaces), groups)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  const rows = groups.filter((g) => !g.hidden && byGroup.has(g))
  const out = [
    '# What Cloud does not do yet',
    '',
    '<!-- Generated by scripts/cloud-availability/render-docs.ts --user from packages/protocol/src/cloud-availability.ts (OPS-09). Do not edit by hand: change the table or the words in scripts/cloud-availability/user-differences.ts and run the script. -->',
    '',
    'This page is for Nexgile Cloud. Cloud shows the same screens as the desktop app, and the agent works the same way, in a workspace in the cloud instead of on your computer. This page lists what the desktop app does that Cloud does not, or not yet, and what to do instead. It is made from the same list the cloud checks every request against, so it stays current.',
    '',
    'Most of these need your own computer: its files, its apps, its browser or its screen. For them, use the desktop app.',
    '',
    '| In the desktop app | In Cloud |',
    '|---|---|',
    ...rows.map((g) => `| ${g.what} | ${g.instead} |`),
    '',
    '## Also different in Cloud',
    '',
    '- **Your AI provider.** Local models and subscription sign-ins are not offered in Cloud yet ([AI connections](./cloud-ai-connections.md)).',
    '- **Files.** Choosing a file uploads it to the workspace, and saving one downloads it ([Workspaces](./cloud-workspaces.md#limits) has the sizes).',
    '- **Work goes on without you.** Closing the tab stops nothing, and a workspace nobody uses stops by itself and wakes when you open it ([Workspaces](./cloud-workspaces.md)).',
    '',
  ]
  return `${out.join('\n')}`
}
