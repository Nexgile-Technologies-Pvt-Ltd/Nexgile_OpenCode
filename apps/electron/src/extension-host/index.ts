/**
 * Extension host entry (#67), built to dist/extension-host.cjs. Runs in an Electron utilityProcess
 * (process.parentPort); under plain Node (tests) it talks over the fork IPC channel (process.send).
 */

import type { HostToMain, MainToHost } from '@nexgile/shared/extensions'
import { ExtensionHost } from './host'

interface ParentPort {
  on(event: 'message', listener: (event: { data: MainToHost }) => void): void
  postMessage(message: HostToMain): void
}

const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort

function send(message: HostToMain): void {
  try {
    if (parentPort) parentPort.postMessage(message)
    else process.send?.(message)
  } catch (error) {
    console.error('[extension-host] Could not send a message:', error)
  }
}

const host = new ExtensionHost(send)

function receive(message: MainToHost): void {
  host.handle(message).catch((error: unknown) => {
    console.error('[extension-host] Handling a message failed:', error)
  })
}

if (parentPort) parentPort.on('message', event => receive(event.data))
else process.on('message', message => receive(message as MainToHost))

// An extension's stray error must not take the other extensions down
process.on('uncaughtException', (error) => {
  send({ type: 'log', channel: 'Extension Host', level: 'error', text: `Uncaught error: ${error instanceof Error && error.stack ? error.stack : String(error)}` })
})
process.on('unhandledRejection', (reason) => {
  send({ type: 'log', channel: 'Extension Host', level: 'error', text: `Unhandled rejection: ${reason instanceof Error && reason.stack ? reason.stack : String(reason)}` })
})
