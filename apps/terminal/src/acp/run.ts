/**
 * `nexgile acp`: speak the Agent Client Protocol to an editor over this program's own input and output. Stdout carries
 * only ACP messages (one JSON a line); words for a person go to stderr. It sets the engine up the headless way that
 * `nexgile -p` does, then hands every line to the agent until the input ends. See `docs/terminal/acp.md`.
 */
import type { Args } from '../args'
import { areKeysLocked, LOCKED, useKeyOfEnv, usable } from '../engine/models'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { VERSION } from '../version'
import { AcpAgent } from './agent'
import { Peer } from './json-rpc'

export async function runAcp(here: Here, _args: Args, _output: Output): Promise<ExitCode> {
  const { engine } = here
  await engine.open()
  const workspaceId = await here.workspaceId()
  await engine.useWorkspace(workspaceId)
  // A key from the environment is taken up as in `-p`; a model is not required to start, only to prompt.
  await useKeyOfEnv(engine.api, here.configDir, here.env).catch(() => undefined)
  if (!usable(await engine.api.listLlmConnectionsWithStatus()).length && (await areKeysLocked(engine.api).catch(() => false))) process.stderr.write(`${LOCKED}\n`)

  const log = (message: string) => process.stderr.write(`${message}\n`)
  const peer = new Peer({
    send: (message) => process.stdout.write(`${JSON.stringify(message)}\n`),
    onError: (message) => log(`acp: ${message}`),
  })
  const agent = new AcpAgent(peer, {
    engine, workspaceId, configDir: here.configDir, env: here.env, version: VERSION,
    appUrl: () => undefined,
  })

  const { promise, resolve } = Promise.withResolvers<void>()
  let buffer = ''
  const onData = (chunk: Buffer | string) => {
    buffer += chunk.toString()
    let at = buffer.indexOf('\n')
    while (at !== -1) {
      const line = buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
      peer.receive(line)
      at = buffer.indexOf('\n')
    }
  }
  const onEnd = () => { if (buffer.trim()) peer.receive(buffer); resolve() }
  process.stdin.on('data', onData)
  process.stdin.once('end', onEnd)
  process.stdin.once('close', onEnd)
  const onSignal = () => resolve()
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, onSignal)
  process.stdout.once('error', () => resolve())

  try {
    await promise
  } finally {
    process.stdin.off('data', onData)
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.off(signal, onSignal)
    agent.close()
    peer.close()
  }
  return EXIT.done
}
