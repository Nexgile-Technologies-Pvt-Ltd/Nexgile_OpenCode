#!/usr/bin/env bun
/**
 * The cloud channel table's tools (RUN-10, `packages/protocol/src/cloud-availability.ts`).
 *
 *   bun run scripts/cloud-availability/draft.ts --report            counts per host and status
 *   bun run scripts/cloud-availability/draft.ts --report --planned  planned entries grouped by issue
 *   bun run scripts/cloud-availability/draft.ts --missing           draft entries for channels the table lacks
 *   bun run scripts/cloud-availability/draft.ts --draft <file>      a whole first draft from the rules below
 *
 * The committed table was drafted from these rules and then reviewed by hand, channel by channel; the
 * script never writes it. `--missing` prints the rules' suggestion for each new channel (paste it into
 * the right group and review it), and every channel the rules cannot decide is named on stderr.
 */
import { writeFileSync } from 'node:fs'
import type { CloudChannelEntry, CloudHost, CloudStatus } from '@nexgile/shared/protocol/cloud-availability'
import { channelFacts, type ChannelFacts } from './facts.ts'

type Draft = CloudChannelEntry & { undecided?: string }

const READ_VERBS = /^(get|list|read|search|check|probe|is)/

/** The method name of `ns:method` (the last part for `a:b:c`). */
export function methodName(channel: string): string {
  return channel.slice(channel.lastIndexOf(':') + 1)
}

const entry = (host: CloudHost, status: CloudStatus, extra: Partial<CloudChannelEntry> & { note: string }, kind: 'invoke' | 'push' = 'invoke'): Partial<CloudChannelEntry> =>
  ({ host, status, kind, ...extra })

/** The group decisions of RUN-10 step 2 (plan §7.2 with its corrections). First match wins. */
const GROUP_RULES: Array<{ match: (f: ChannelFacts) => boolean; decide: (f: ChannelFacts) => Partial<CloudChannelEntry> }> = [
  { match: f => ['theme:getApp', 'theme:getPresets', 'theme:loadPreset', 'theme:getWorkspaceColorTheme', 'theme:getAllWorkspaceThemes'].includes(f.channel),
    decide: () => entry('runner', 'available', { minRole: 'viewer', note: 'Reads theme files in the runner\'s config and workspace folders.' }) },
  { match: f => ['theme:setWorkspaceColorTheme', 'theme:broadcastWorkspaceTheme'].includes(f.channel),
    decide: () => entry('runner', 'available', { minRole: 'owner', note: 'The workspace\'s theme is a setting of the shared workspace.' }) },
  { match: f => ['keybindings', 'dialog', 'notification', 'theme'].includes(f.namespace) && !f.rendererListens || ['theme:systemChanged', 'theme:preferencesChanged', 'keybindings:changed', 'notification:navigate'].includes(f.channel),
    decide: f => entry('web', 'planned', { issue: 'WEB-02', note: 'Kept per browser by the web app.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => f.channel === 'appearance:getRichToolDescriptions', decide: () => entry('runner', 'available', { minRole: 'viewer', note: 'As on the desktop.' }) },
  { match: f => f.channel === 'appearance:setRichToolDescriptions', decide: () => entry('runner', 'available', { minRole: 'owner', note: 'A setting for every member.' }) },
  { match: f => f.namespace === 'shell', decide: () => entry('runner', 'available', { minRole: 'viewer', note: 'Asks the tab through a client capability.' }) },
  { match: f => f.channel === 'window:switchWorkspace', decide: () => entry('runner', 'available', { minRole: 'viewer', note: 'Keeps the tab\'s push routing with the workspace.' }) },
  { match: f => f.namespace === 'browserPane', decide: f => entry('runner', 'planned', { issue: 'RUN-14', ...(f.rendererListens ? {} : { minRole: 'editor' as const }), note: 'The runner\'s browser.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => ['browserSettings', 'browserWorkflow'].includes(f.namespace), decide: f => entry('runner', 'planned', { issue: 'RUN-18', ...(f.rendererListens ? {} : { minRole: 'owner' as const }), note: 'The runner\'s browser settings.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => ['browserCookies', 'chromeBrowser'].includes(f.namespace), decide: () => entry('none', 'available', { note: 'Browser profiles and the Chrome of the person\'s computer.' }) },
  { match: f => f.namespace === 'terminal', decide: f => entry('runner', 'planned', { issue: 'RUN-07', ...(f.rendererListens ? {} : { minRole: 'editor' as const }), note: 'Terminals in the runner.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => f.namespace === 'lsp' || (f.namespace === 'debug' && f.channel !== 'debug:log'), decide: f => entry('runner', 'planned', { issue: 'RUN-13', ...(f.rendererListens ? {} : { minRole: 'editor' as const }), note: 'Language servers and the debugger in the runner.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => ['window', 'menu', 'update', 'badge', 'power', 'background', 'deeplink', 'gitbash', 'extensions', 'office', 'vscodeImport', 'editorSettings', 'about', 'releaseNotes', 'claudeCodeSync', 'auth', 'transfer'].includes(f.namespace),
    decide: f => entry('none', 'available', { note: 'A desktop app feature.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => f.namespace === 'account', decide: () => entry('platform', 'planned', { issue: 'PLT-03', note: 'The Nexgile account is the cloud sign-in.' }) },
  { match: f => f.namespace === 'telemetry', decide: f => entry('runner', 'planned', { issue: 'RUN-12', minRole: /^get/.test(methodName(f.channel)) ? 'viewer' : 'owner', note: 'The customer\'s own OpenTelemetry export.' }) },
  { match: f => f.channel === 'workspaces:get', decide: () => entry('runner', 'available', { minRole: 'viewer', note: 'The runner\'s one engine workspace.' }) },
  { match: f => f.namespace === 'workspaces', decide: () => entry('none', 'available', { note: 'RUN-03 creates the one engine workspace of a cloud workspace.' }) },
  { match: f => f.namespace === 'trust', decide: f => entry('runner', 'planned', { issue: 'RUN-05', minRole: READ_VERBS.test(methodName(f.channel)) ? 'viewer' : 'owner', note: 'Repository trust with the cloud rules.' }) },
  { match: f => f.channel === 'tools:getBrowserToolEnabled' || f.channel === 'tools:setBrowserToolEnabled', decide: f => entry('runner', 'planned', { issue: 'RUN-06', minRole: f.channel.includes(':get') ? 'viewer' : 'owner', note: 'The agent\'s browser tool in the runner.' }) },
  { match: f => f.namespace === 'tools', decide: f => entry('runner', 'available', { minRole: READ_VERBS.test(methodName(f.channel)) ? 'viewer' : 'owner', note: 'The agents\' use of programs on the workspace\'s own screen (MCH-7).' }) },
  { match: f => f.channel === 'file:openDialog', decide: () => entry('runner', 'available', { minRole: 'editor', note: 'Asks the tab, which uploads the picked files.' }) },
  { match: f => f.channel === 'file:readUserAttachment', decide: () => entry('runner', 'available', { minRole: 'editor', note: 'Only files inside the workspace\'s uploads folder (runner override).' }) },
  { match: f => f.channel === 'file:grantHtmlPreviewFolder', decide: () => entry('web', 'planned', { issue: 'WEB-09', note: 'Previews of runner files in the browser.' }) },
  { match: f => ['skills:openEditor', 'skills:openFinder', 'plugins:openFolder', 'specs:openEditor', 'specs:openFinder', 'docs:open', 'mcpConfig:openFile', 'onboarding:startMcpOAuth', 'threads:getWakeLink', 'threads:openTrace', 'settings:setNetworkProxy'].includes(f.channel),
    decide: f => entry('none', 'available', { note: 'Opens something on the computer the app runs on.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => f.namespace === 'sandbox', decide: f => entry('runner', 'planned', { issue: 'RUN-16', minRole: 'viewer', note: 'Read only: the cloud always sandboxes commands.' }) },
  { match: f => f.channel === 'privacy:getCredentialStorage', decide: () => entry('runner', 'planned', { issue: 'RUN-04', minRole: 'viewer', note: 'Reports the cloud secret protector.' }) },
  { match: f => f.namespace === 'privacy', decide: () => entry('none', 'available', { note: 'Crash reports are the platform\'s (RUN-12).' }) },
  { match: f => f.namespace === 'managedSettings', decide: f => entry('runner', 'available', { ...(f.rendererListens ? {} : { minRole: 'viewer' as const }), note: 'Read only; the organisation\'s AI settings (WEB-17).' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => ['chatgpt', 'copilot'].includes(f.namespace) || ['onboarding:startClaudeOAuth', 'onboarding:exchangeClaudeCode', 'onboarding:hasClaudeOAuthState', 'onboarding:clearClaudeOAuthState'].includes(f.channel),
    decide: f => entry('runner', 'planned', { issue: 'RUN-11', ...(f.rendererListens ? {} : { minRole: 'owner' as const }), note: 'Provider sign-ins with hosted callbacks.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => f.namespace === 'oauth' || f.channel === 'sources:saveCredentials' || f.channel === 'sources:startOAuth',
    decide: f => entry('runner', 'planned', { issue: 'WEB-16', minRole: f.channel === 'oauth:revoke' ? 'owner' : 'editor', note: 'Source sign-ins with hosted callbacks.' }) },
  { match: f => ['sources:create', 'sources:delete', 'sources:setToolPermission', 'mcpConfig:install', 'mcpConfig:projectDecide', 'settings:setMcpApprovedEnvVars'].includes(f.channel),
    decide: () => entry('runner', 'available', { minRole: 'owner', note: 'Changes what every member\'s sessions can reach.' }) },
  { match: f => ['catalog', 'marketplaces'].includes(f.namespace), decide: f => entry('runner', 'available', { minRole: READ_VERBS.test(methodName(f.channel)) || f.channel === 'catalog:searchMcp' ? 'viewer' : 'owner', note: 'Settings of the runner.' }) },
  { match: f => ['threads:runApp', 'threads:stopApp', 'threads:getApps'].includes(f.channel), decide: f => entry('runner', 'available', { minRole: f.channel === 'threads:getApps' ? 'viewer' : 'editor', note: 'The thread\'s app in a sandbox of the runner (RUN-17).' }) },
  { match: f => f.namespace === 'input', decide: f => entry('runner', 'available', { ...(f.rendererListens ? {} : { minRole: /^set/.test(methodName(f.channel)) ? 'owner' as const : f.channel === 'input:transcribeVoice' ? 'editor' as const : 'viewer' as const }), note: 'As on the desktop.' }, f.rendererListens ? 'push' : 'invoke') },
  { match: f => ['caching', 'rtk', 'agentIgnore'].includes(f.namespace), decide: f => entry('runner', 'available', { minRole: READ_VERBS.test(methodName(f.channel)) ? 'viewer' : 'owner', note: 'A setting for every member.' }) },
  { match: f => f.namespace === 'system', decide: () => entry('runner', 'available', { minRole: 'viewer', note: 'The runner\'s own values.' }) },
  { match: f => f.channel === 'settings:setBrowserSitePolicy', decide: () => entry('runner', 'planned', { issue: 'RUN-18', minRole: 'owner', note: 'The runner\'s browser site policy.' }) },
  { match: f => f.namespace === 'memory', decide: f => entry('runner', 'available', { minRole: f.channel === 'memory:setSettings' ? 'owner' : /^get/.test(methodName(f.channel)) ? 'viewer' : 'editor', note: 'As on the desktop.' }) },
]

/** The rules' entry for one channel. */
export function draftEntry(f: ChannelFacts): Draft {
  for (const rule of GROUP_RULES) {
    if (!rule.match(f)) continue
    const decided = rule.decide(f)
    if (decided.kind === 'push') delete decided.minRole
    return decided as Draft
  }
  const isPush = f.rendererListens || (!f.handledByCore && !f.rendererInvokes && f.namedInServerCore)
  if (isPush) {
    if (f.namedInServerCore) return { host: 'runner', status: 'available', kind: 'push', note: 'Pushed by the runner, as on the desktop.' }
    if (f.namedInDesktopMain) return { host: 'web', status: 'planned', issue: 'WEB-02', kind: 'push', note: 'Pushed by the desktop main process; the web host\'s.' }
    return { host: 'none', status: 'available', kind: 'push', note: 'Nothing emits it.', undecided: 'push channel with no emitter' }
  }
  if (f.handledByCore && !f.local) {
    return { host: 'runner', status: 'available', kind: 'invoke', minRole: READ_VERBS.test(methodName(f.channel)) ? 'viewer' : 'editor', note: 'As on the desktop.' }
  }
  if (f.handledByCore) return { host: 'runner', status: 'available', kind: 'invoke', minRole: 'owner', note: 'As on the desktop.', undecided: 'LOCAL_ONLY channel handled by core' }
  return { host: 'none', status: 'available', kind: 'invoke', note: 'Only the desktop main process handles it.', undecided: 'not handled by core' }
}

function literal(channel: string, e: CloudChannelEntry): string {
  const parts = [`host: '${e.host}'`, `status: '${e.status}'`]
  if (e.issue) parts.push(`issue: '${e.issue}'`)
  if (e.minRole) parts.push(`minRole: '${e.minRole}'`)
  if (e.callers) parts.push(`callers: '${e.callers}'`)
  parts.push(`kind: '${e.kind}'`, `note: ${JSON.stringify(e.note)}`)
  return `  '${channel}': { ${parts.join(', ')} },`
}

async function main(argv: string[]): Promise<number> {
  const facts = await channelFacts()
  if (argv.includes('--report')) {
    const { CLOUD_CHANNELS } = await import('@nexgile/shared/protocol/cloud-availability')
    const entries = Object.entries(CLOUD_CHANNELS)
    if (argv.includes('--planned')) {
      const byIssue = new Map<string, string[]>()
      for (const [channel, e] of entries) if (e.status === 'planned') byIssue.set(e.issue ?? '(none)', [...(byIssue.get(e.issue ?? '(none)') ?? []), channel])
      for (const issue of [...byIssue.keys()].sort()) {
        const channels = byIssue.get(issue)!
        console.log(`${issue} (${channels.length}): ${channels.join(', ')}`)
      }
      return 0
    }
    const counts = new Map<string, number>()
    for (const [, e] of entries) counts.set(`${e.host} ${e.status}`, (counts.get(`${e.host} ${e.status}`) ?? 0) + 1)
    console.log(`${entries.length} entries for ${facts.length} channels`)
    for (const key of [...counts.keys()].sort()) console.log(`${key.padEnd(20)} ${counts.get(key)}`)
    return 0
  }
  const drafts = facts.map(f => ({ f, d: draftEntry(f) }))
  const undecided = drafts.filter(x => x.d.undecided)
  for (const { f, d } of undecided) console.error(`undecided: ${f.channel} (${d.undecided})`)
  if (argv.includes('--missing')) {
    const { CLOUD_CHANNELS } = await import('@nexgile/shared/protocol/cloud-availability')
    const missing = drafts.filter(x => !Object.prototype.hasOwnProperty.call(CLOUD_CHANNELS, x.f.channel))
    for (const { f, d } of missing) console.log(`// ${f.namespace}\n${literal(f.channel, d)}`)
    const known = new Set(facts.map(f => f.channel))
    for (const channel of Object.keys(CLOUD_CHANNELS)) if (!known.has(channel)) console.log(`// not a channel any more: ${channel}`)
    if (missing.length === 0) console.error('every channel has an entry')
    return 0
  }
  const at = argv.indexOf('--draft')
  if (at >= 0 && argv[at + 1]) {
    const lines: string[] = []
    let ns = ''
    for (const { f, d } of drafts) {
      if (f.namespace !== ns) { ns = f.namespace; lines.push('', `  // ${ns}`) }
      lines.push(literal(f.channel, d))
    }
    writeFileSync(argv[at + 1]!, `${lines.join('\n')}\n`)
    console.error(`wrote ${drafts.length} draft entries (${undecided.length} undecided) to ${argv[at + 1]}`)
    return 0
  }
  console.error('usage: draft.ts --report [--planned] | --missing | --draft <file>')
  return 2
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
