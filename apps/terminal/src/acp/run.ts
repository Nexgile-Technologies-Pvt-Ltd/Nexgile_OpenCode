/**
 * `nexgile acp`: an editor starts this program and speaks the Agent Client Protocol with it, one message a line. The output carries nothing
 * else; words for a person go to the error output, which editors keep as a log. See `docs/terminal/acp.md`.
 */
import { StringDecoder } from 'node:string_decoder'
import type { Args } from '../args'
import { areKeysLocked, LOCKED, useKeyOfEnv, usable } from '../engine/models'
import { EXIT, type ExitCode } from '../exit-codes'
import { folderOf, type Here } from '../here'
import { openPage } from '../page'
import { wishesOf } from '../screen/run'
import { Talk } from '../talk/talk'
import { VERSION } from '../version'
import { AcpAgent } from './agent'
import { Peer } from './json-rpc'

/** How long the chats may take to be left when the editor is gone */
const LEAVES_WITHIN_MS = 3_000

export async function runAcp(here: Here, args: Args): Promise<ExitCode> {
  const { engine } = here
  const log = (message: string) => { process.stderr.write(`nexgile acp: ${message}\n`) }
  const { promise: over, resolve: end } = Promise.withResolvers<ExitCode>()
  // The reader may be gone before we are
  process.stdout.once('error', () => end(EXIT.done))
  const peer = new Peer({ send: (message) => { process.stdout.write(`${JSON.stringify(message)}\n`) }, onError: log })
  const agent = new AcpAgent(peer, {
    engine, version: VERSION, folderOf,
    talk: (folder, options) => new Talk({
      engine, folder, ...options,
      workspaceId: () => here.workspaceId(),
      branch: here.branch,
      env: here.env,
      wishes: wishesOf(args),
      history: { entries: [], add: () => {} },
      isTrusting: args.isTrusted || here.env.NEXGILE_ACP_TRUST === '1',
      openPage, signIn: here.signIn, signInCode: here.signInCode,
    }),
    doctor: async () => (await (await import('../commands/doctor')).examine(here)).lines(100),
  })

  // Only when the program serves the editor: an engine learns with the connection what it can ask for
  await engine.open()
  const workspaceId = await here.workspaceId()
  await engine.useWorkspace(workspaceId)
  await useKeyOfEnv(engine.api, here.configDir, here.env).catch(() => null)
  if (!usable(await engine.api.listLlmConnectionsWithStatus()).length && await areKeysLocked(engine.api)) log(LOCKED)

  const decoder = new StringDecoder('utf8')
  const parts: string[] = []
  const onData = (chunk: Buffer) => {
    const lines = decoder.write(chunk).split('\n')
    const last = lines.pop()!
    for (const line of lines) {
      peer.receive([...parts.splice(0), line].join(''))
    }
    if (last) parts.push(last)
  }
  const onEnd = () => end(EXIT.done)
  const onSignal = () => end(EXIT.interrupted)
  process.stdin.on('data', onData)
  process.stdin.once('end', onEnd)
  process.stdin.once('close', onEnd)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, onSignal)

  const code = await over
  process.stdin.off('data', onData)
  process.stdin.pause()
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([agent.close(), new Promise<void>((done) => { timer = setTimeout(done, LEAVES_WITHIN_MS) })])
  clearTimeout(timer)
  peer.close()
  return code
}
