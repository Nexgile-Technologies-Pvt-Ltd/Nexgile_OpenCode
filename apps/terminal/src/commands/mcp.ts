/** `nexgile mcp`: the sources that the agent may use, which are those of the desktop app. */
import type { LoadedSource, McpSourceConfig } from '@nexgile/shared/sources'
import { UsageError } from '../args'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { pad, clean, wrap, width } from '../screen/text'

const USAGE = [
  'nexgile mcp list                                    The sources of this computer',
  'nexgile mcp add <name> <address>                    A server that answers at an address',
  'nexgile mcp add <name> -- <program> [what follows]  A server that runs on this computer',
  'nexgile mcp test <name>                             Try it, and show its tools',
  'nexgile mcp login <name>                            Sign in at it, in the browser',
  'nexgile mcp remove <name>                           Take it away',
].join('\n')

const STATES: Record<string, string> = { connected: 'works', needs_auth: 'needs a sign-in', failed: 'does not answer', untested: 'not tried yet', local_disabled: 'off' }

/** `KEY=value` before the program are variables for it, as in a shell. */
export function serverOf(words: string[]): McpSourceConfig {
  const [first = ''] = words
  if (/^https?:\/\//i.test(first)) {
    if (words.length > 1) throw new UsageError('After the address nothing follows. A key goes in with: nexgile mcp login <name>')
    let url: URL
    try { url = new URL(first) } catch { throw new UsageError(`${first} is no address.`) }
    if (url.username || url.password) throw new UsageError('A password does not belong into the address: it would stand in the settings. Use nexgile mcp login <name>.')
    return { transport: 'http', url: url.href, authType: 'none' }
  }
  const env: Record<string, string> = {}
  let at = 0
  for (; at < words.length; at++) {
    const pair = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(words[at]!)
    if (!pair) break
    env[pair[1]!] = pair[2]!
  }
  const command = words[at]
  if (!command) throw new UsageError(`What should it run, or where does it answer?\n${USAGE}`)
  return { transport: 'stdio', command, args: words.slice(at + 1), ...(Object.keys(env).length ? { env } : {}) }
}

export async function mcp(here: Here, [what = 'list', name, ...rest]: string[], isJson: boolean, output: Output): Promise<ExitCode> {
  if (!['list', 'add', 'test', 'login', 'remove'].includes(what)) throw new UsageError(`There is no nexgile mcp ${what}.\n${USAGE}`)
  if (what !== 'list' && !name) throw new UsageError(USAGE)
  const server = what === 'add' ? serverOf(rest) : null
  const { engine } = here
  const { api } = engine
  await engine.open()
  const workspace = await here.workspaceId()
  await engine.useWorkspace(workspace)
  const all = await api.getSources(workspace)
  const find = (): LoadedSource => {
    const found = all.find(({ config }) => config.slug === name || config.name.toLowerCase() === name!.toLowerCase())
    if (!found) throw new UsageError(`There is no source "${name}". nexgile mcp list shows them all.`)
    return found
  }

  if (what === 'list') {
    if (isJson) output.out(JSON.stringify(all.map(({ config }) => ({ name: config.name, id: config.slug, type: config.type, on: config.enabled, state: config.connectionStatus ?? 'untested' }))))
    else if (!all.length) output.note(`There is no source yet.\n${USAGE}`)
    else {
      const left = Math.max(...all.map(({ config }) => width(clean(config.slug)))) + 2
      output.lines(all.flatMap(({ config }) => wrap([{ text: clean(config.name) }, { text: `  ${[config.type, config.enabled ? STATES[config.connectionStatus ?? 'untested'] : 'off', config.mcp?.url ?? config.mcp?.command ?? ''].filter(Boolean).join(' · ')}`, style: { tone: 'quiet' } }], output.cells, pad([{ text: clean(config.slug), style: { tone: 'accent' } }], left), [{ text: ' '.repeat(left) }])))
    }
    return EXIT.done
  }
  if (what === 'add') {
    if (all.some(({ config }) => config.slug === name || config.name.toLowerCase() === name!.toLowerCase())) throw new UsageError(`There is a source "${name}" already. Take it away first: nexgile mcp remove ${name}`)
    const made = await api.createSource(workspace, { name: name!, provider: 'custom', type: 'mcp', mcp: server!, enabled: true })
    output.note(`${made.name} is added as ${made.slug}.`)
    return test(here, workspace, made.slug, isJson, output)
  }
  const { config } = find()
  if (what === 'test') return test(here, workspace, config.slug, isJson, output)
  if (what === 'remove') {
    await api.deleteSource(workspace, config.slug)
    output.note(`${config.name} is gone.`)
    return EXIT.done
  }
  await here.signIn(config.slug, (url) => output.note(`Open this page where you are:\n${url}`))
  output.note(`Signed in at ${config.name}.`)
  return EXIT.done
}

async function test({ engine: { api } }: Here, workspace: string, slug: string, isJson: boolean, output: Output): Promise<ExitCode> {
  const answer = await api.testSource(workspace, slug)
  const tools = answer.status === 'connected' ? await api.getMcpTools(workspace, slug) : null
  if (isJson) output.out(JSON.stringify({ state: answer.status, error: answer.error ?? null, tools: tools?.tools?.map((tool) => tool.name) ?? [] }))
  else if (answer.status === 'needs_auth') output.note(`It needs a sign-in: nexgile mcp login ${slug}`)
  else if (answer.status === 'failed') output.note(`It does not answer: ${clean(answer.error ?? 'no reason was given')}`)
  else output.out(`It works.${tools?.tools?.length ? ` Its tools: ${tools.tools.map((tool) => clean(tool.name)).join(', ')}` : ''}`)
  return answer.status === 'connected' ? EXIT.done : EXIT.failed
}
