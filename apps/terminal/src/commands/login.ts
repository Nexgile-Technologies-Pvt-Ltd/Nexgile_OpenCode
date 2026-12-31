/**
 * `nexgile login`: the key of a model provider, typed or through the pipe. It is never an argument: those stand in the shell's history.
 * `nexgile login cloud` signs in to Nexgile Cloud (`cloud.ts`).
 */
import { UsageError } from '../args'
import { allProviders, keysInEnv, PROVIDERS, setUpProvider, type Provider } from '../engine/models'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { Prompter } from '../plain/prompt'
import { hasInput, readInput } from '../print/input'
import { CLOUD, loginCloud } from './cloud'

const providerOf = (all: Provider[], name: string): Provider => {
  const found = all.find((one) => one.id === name.toLowerCase() || one.name.toLowerCase() === name.toLowerCase())
  if (!found) throw new UsageError(`There is no provider "${name}" here. There are: ${all.map((one) => one.id).join(', ')}. For Nexgile Cloud: nexgile login cloud. For a server of your own: nexgile login --url <address> --model <name>`)
  return found
}

async function open({ engine, workspaceId }: Here): Promise<void> {
  await engine.open()
  await engine.useWorkspace(await workspaceId())
}

/** A model server of one's own. It may work without a key; one that is needed comes through the pipe, or is typed when the server asks for it. */
async function ownServer(here: Here, { url, model }: { url: string; model?: string }, output: Output): Promise<ExitCode> {
  if (!/^https?:\/\/\S+$/i.test(url)) throw new UsageError(`${url} is no address. It begins with http:// or https://.`)
  if (!model) throw new UsageError('Which model of this server? Add --model <name>.')
  let key = hasInput() ? (await readInput()).trim() : ''
  if (!key && process.stdin.isTTY) {
    const prompter = new Prompter()
    key = (await prompter.line('The key of the server (it is not shown; nothing when it needs none): ', { isSecret: true }))?.trim() ?? ''
    prompter.close()
  }
  await open(here)
  output.note(`Trying ${url}…`)
  await setUpProvider(here.engine.api, { key, address: { url, model } })
  output.note(`${model} is ready. The desktop app uses it as well.`)
  return EXIT.done
}

export async function login(here: Here, rest: string[], own: { url?: string; model?: string }, output: Output): Promise<ExitCode> {
  if (own.url !== undefined) return ownServer(here, { ...own, url: own.url }, output)
  const [name, extra] = rest
  if (name?.toLowerCase() === CLOUD) return loginCloud(here, rest.slice(1), output)
  if (extra !== undefined) throw new UsageError(`A key does not belong into the command: it would stay in the history of the shell. Send it through the pipe, or type it after: nexgile login ${name}`)
  let key = hasInput() ? (await readInput()).trim() : ''
  if (key && name === undefined) throw new UsageError(`Whose key is it? nexgile login <${PROVIDERS.map((one) => one.id).join('|')}>`)
  if (!key && !process.stdin.isTTY) throw new UsageError('Nobody can type a key here. Send it through the pipe: printenv MY_KEY | nexgile login anthropic')
  await open(here)
  const all = await allProviders(here.engine.api)
  let provider = name === undefined ? null : providerOf(all, name)
  if (!key) {
    const prompter = new Prompter()
    try {
      if (!provider) {
        const chosen = await prompter.choose('What do you want to set up?', [...all.map((one) => `The key of ${one.name}`), 'Nexgile Cloud: sign in with a code'])
        if (chosen === null) return EXIT.interrupted
        if (chosen === all.length) {
          prompter.close()
          return await loginCloud(here, [], output)
        }
        provider = all[chosen]!
      }
      const { id } = provider
      const found = keysInEnv(here.env).find((one) => one.provider.id === id)
      if (found) {
        const chosen = await prompter.choose(`There is a key in ${found.variable}.`, ['Use it', 'Type another one'])
        if (chosen === null) return EXIT.interrupted
        if (chosen === 0) key = found.key
      }
      if (!key) key = (await prompter.line(`The key of ${provider.name} (it is not shown): `, { isSecret: true }))?.trim() ?? ''
    } finally {
      prompter.close()
    }
    if (!key) return EXIT.interrupted
  }
  output.note(`Trying the key at ${provider!.name}…`)
  await setUpProvider(here.engine.api, { provider: provider!, key })
  output.note(`${provider!.name} is ready. The desktop app uses the same key.`)
  return EXIT.done
}
