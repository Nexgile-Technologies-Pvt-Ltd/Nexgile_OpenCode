/** `nexgile logout`: signs out of Nexgile Cloud, or takes the key of a model provider away. */
import { UsageError } from '../args'
import { allProviders, slugOf } from '../engine/models'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { CLOUD, signOutOfCloud } from './cloud'

export async function logout(here: Here, rest: string[], output: Output): Promise<ExitCode> {
  const [name = CLOUD, extra] = rest
  if (extra !== undefined) throw new UsageError('nexgile logout takes one name: nexgile logout, or nexgile logout <provider>.')
  await here.engine.open()
  const workspaceId = await here.workspaceId()
  await here.engine.useWorkspace(workspaceId)
  const { api } = here.engine
  const wanted = name.toLowerCase()
  if (wanted === CLOUD) return signOutOfCloud({ api, workspaceId, output })
  const [connections, providers] = await Promise.all([api.listLlmConnectionsWithStatus(), allProviders(api)])
  const provider = providers.find((one) => one.id === wanted || one.name.toLowerCase() === wanted)
  // One that this program made for a provider, or the very connection that `nexgile config` names
  const slug = provider ? slugOf(provider) : wanted
  const connection = connections.find((one) => one.slug === slug) ?? connections.find((one) => one.slug === wanted || one.name.toLowerCase() === wanted)
  if (!connection) {
    const names = connections.map((one) => one.slug)
    throw new UsageError(`There is no key of "${name}" here. ${names.length ? `There are: ${names.join(', ')}.` : 'There is none at all.'}`)
  }
  const answer = await api.deleteLlmConnection(connection.slug)
  if (answer.code === 'cannotDeleteOnlyProfile') {
    // The app always keeps one connection, but not its key. This is the way in which it signs any connection out, whatever its name says
    const { success } = await api.chatGptLogout(connection.slug)
    if (!success) throw new Error(`The key of ${connection.name} could not be taken away.`)
    output.note(`The key of ${connection.name} is gone, also from the desktop app of this computer. Its name stays in the list: the app keeps one connection at least.`)
    return EXIT.done
  }
  if (!answer.success) throw new Error(answer.error ?? `The key of ${connection.name} could not be taken away.`)
  output.note(`The key of ${connection.name} is gone, also from the desktop app of this computer.`)
  return EXIT.done
}
