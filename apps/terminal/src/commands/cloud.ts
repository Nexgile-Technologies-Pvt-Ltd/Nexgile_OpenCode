/**
 * `nexgile login cloud` and `nexgile logout`: the account of this computer at Nexgile Cloud, which the desktop app uses as well. The person allows
 * it in a browser, here or on any other computer, with a code; no password and no key is typed into the terminal.
 */
import type { CloudCodeSignIn, CloudSpecsStatus } from '@nexgile/shared/cloud/types'
import { UsageError } from '../args'
import type { EngineApi } from '../engine/connection'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { hasBrowser, openPage } from '../page'
import { Prompter } from '../plain/prompt'
import { clean } from '../screen/text'

export const CLOUD = 'cloud'
type CloudApi = Pick<EngineApi, 'signInToCloudWithCode' | 'waitForCloudCode' | 'cancelCloudSpecsSignIn' | 'getCloudSpecsStatus' | 'signOutCloudAccount'>

const hostOf = (address: string): string => URL.parse(address)?.host ?? clean(address)

export const nameOf = ({ me }: Pick<CloudSpecsStatus, 'me'>): string => clean(me?.name && me.email ? `${me.name} (${me.email})` : me?.name ?? me?.email ?? '')

const NOT_THERE: Record<Exclude<CloudCodeSignIn['state'], 'signed_in' | 'waiting'>, (address: string, message: string) => string> = {
  refused: () => 'The sign-in was refused in the browser. Nothing changed here.',
  expired: () => 'Nobody typed the code in time. Nothing changed here; nexgile login cloud begins again.',
  cancelled: () => 'The sign-in was stopped. Nothing changed here.',
  not_offered: (address) => `${hostOf(address)} does not offer the sign-in from a terminal, or not to everybody yet. Whoever looks after it can switch it on.`,
  unreachable: (address, message) => message || `${hostOf(address)} does not answer.`,
  failed: (_address, message) => `The sign-in did not work: ${message || 'no reason was given'}`,
  no_address: (_address, message) => message || 'Which address does your Nexgile Cloud have? nexgile login cloud <address>',
}

export interface CloudSignIn {
  api: CloudApi
  workspaceId: string
  address?: string
  output: Pick<Output, 'note'>
  /** Asks for the address when this computer knows none; null: the person gave none */
  askAddress?: () => Promise<string | null>
  /** Opens the page where the person sits; false: there is no browser here */
  open?: (url: string) => Promise<boolean>
  /** Calls back when the person wants to stop, and answers how to end that */
  onStop?: (stop: () => void) => () => void
}

async function openHere(url: string): Promise<boolean> {
  if (!hasBrowser()) return false
  return openPage(url).then(() => true, () => false)
}

function onCtrlC(stop: () => void): () => void {
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  return () => { process.off('SIGINT', stop); process.off('SIGTERM', stop) }
}

async function askAddressHere(): Promise<string | null> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null
  const prompter = new Prompter()
  try {
    return (await prompter.line('The address of your Nexgile Cloud: '))?.trim() || null
  } finally {
    prompter.close()
  }
}

export async function signInToCloud({ api, workspaceId, address, output, askAddress = askAddressHere, open = openHere, onStop = onCtrlC }: CloudSignIn): Promise<ExitCode> {
  let isStopped = false
  const cancel = () => api.cancelCloudSpecsSignIn(workspaceId).catch(() => {})
  const end = onStop(() => { isStopped = true; void cancel() })
  try {
    let now = await api.signInToCloudWithCode(address)
    if (now.state === 'no_address' && address === undefined) {
      const typed = await askAddress()
      if (typed) now = await api.signInToCloudWithCode(typed)
    }
    const wasSignedIn = now.state === 'signed_in'
    // Ctrl+C while the address was still being asked: there was nothing to cancel then
    if (isStopped) await cancel()
    if (now.state === 'waiting') {
      const { userCode, page, pageWithCode, expiresAt } = now
      const isOpen = !isStopped && await open(pageWithCode)
      const minutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60_000))
      output.note([
        isOpen ? 'A page opens in your browser. Look whether it shows this code, and allow the sign-in there:' : `Open ${page} on any computer or phone, and type this code there:`,
        '', `    ${userCode}`, '',
        ...(isOpen ? [`If no page opens: ${page}`] : []),
        `The code works for ${minutes} minutes. Give it to nobody. Waiting; Ctrl+C stops.`,
      ].join('\n'))
      while (now.state === 'waiting') {
        now = await api.waitForCloudCode()
        // Another window of this computer began anew: this code does not count any more
        if (now.state === 'waiting' && now.userCode !== userCode) now = { state: 'cancelled', address: now.address, message: 'Another sign-in began on this computer, so this one ended.' }
      }
    }
    if (now.state !== 'signed_in') {
      output.note(now.state === 'cancelled' && now.message ? now.message : NOT_THERE[now.state](now.address ?? address ?? '', clean(now.message ?? '')))
      if (isStopped) return EXIT.interrupted
      return now.state === 'no_address' ? EXIT.usage : EXIT.failed
    }
    const name = nameOf(await api.getCloudSpecsStatus(workspaceId).catch(() => ({})))
    output.note(`${wasSignedIn ? 'You are signed in already' : 'Signed in'} at ${hostOf(now.address)}${name ? ` as ${name}` : ''}. The desktop app of this computer uses the same sign-in.`)
    return EXIT.done
  } finally {
    end()
  }
}

export async function signOutOfCloud({ api, workspaceId, output }: Pick<CloudSignIn, 'api' | 'workspaceId' | 'output'>): Promise<ExitCode> {
  const { account } = await api.getCloudSpecsStatus(workspaceId)
  if (!account.address) {
    output.note('Nobody is signed in to Nexgile Cloud on this computer.')
    return EXIT.done
  }
  await api.signOutCloudAccount(workspaceId)
  output.note(`Signed out of ${hostOf(account.address)}, also in the desktop app of this computer. The chats and keys here stay.`)
  return EXIT.done
}

export async function loginCloud(here: Here, rest: string[], output: Output): Promise<ExitCode> {
  const [address, extra] = rest
  if (extra !== undefined) throw new UsageError('nexgile login cloud takes one address at most.')
  await here.engine.open()
  const workspaceId = await here.workspaceId()
  await here.engine.useWorkspace(workspaceId)
  return signInToCloud({ api: here.engine.api, workspaceId, output, ...(address === undefined ? {} : { address }) })
}
