/** `nexgile -p` from the call to its number: the task and its input, a model, the folder, and one chat for the work. */
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { UsageError, type Args } from '../args'
import { areKeysLocked, choicesOf, findModel, LOCKED, usable, useKeyOfEnv, withoutTakenKeys } from '../engine/models'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { chatOptions, findChat } from '../talk/chats'
import { withMentions } from '../talk/files'
import { count, folderState, partsText, trustAsItIs, waitingWords } from '../talk/folder-parts'
import { sourcesNamed } from '../talk/talk'
import { hasInput, readInput, withInput } from './input'
import { print } from './print'

const NO_MODEL = 'No model is set up. Put the key of a provider into the environment (such as ANTHROPIC_API_KEY), or run: nexgile login'

export async function runPrint(here: Here, args: Args, output: Output): Promise<ExitCode> {
  const input = args.hasNoInput || !hasInput() ? '' : await readInput(process.stdin, () => output.note('Waiting for the input. If there is none, use --no-input.'))
  const given = withInput(withMentions(args.rest.join(' '), here.folder), input)
  if (!given.text.trim()) throw new UsageError('What should be done? Write the task after it: nexgile -p "Repair the failing test"')

  const stop = new AbortController()
  const onSignal = () => {
    // Asked twice: at once. The engine stops the work of a program that is gone.
    if (stop.signal.aborted) process.exit(EXIT.interrupted)
    stop.abort()
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, onSignal)
  process.stdout.once('error', () => stop.abort())
  const note = args.isJson ? null : output.note

  const { engine } = here
  await engine.open()
  const { api } = engine
  const workspaceId = await here.workspaceId()
  await engine.useWorkspace(workspaceId)
  if (!usable(await api.listLlmConnectionsWithStatus()).length && await areKeysLocked(api)) { output.note(LOCKED); return EXIT.noModel }
  const used = await useKeyOfEnv(api, here.configDir, here.env)
  // With --json the steps are on the output. What is about the whole run stays beside it, or nobody would know why commands are refused
  if (used) output.note(`Using the key in ${used.variable} (${used.provider.name}).`)
  const connections = usable(await api.listLlmConnectionsWithStatus())
  if (!connections.length) { output.note(NO_MODEL); return EXIT.noModel }
  if (await api.isFolderTrusted(here.folder)) {
    // Trusted once is not trusted for ever: a hook that is new or was changed since waits for a person, also with --trust
    const waiting = waitingWords((await folderState(engine, workspaceId, here.folder)).waiting)
    if (waiting) output.note(`${waiting}, and will not run before that. Start nexgile here to look at it, or allow it with nexgile config trust yes.`)
  } else if (args.isTrusted) {
    const allowed = await trustAsItIs(engine, workspaceId, here.folder)
    if (count(allowed)) output.note(`Allowed with --trust:\n${partsText(allowed)}`)
  } else output.note('This folder is not trusted: its hooks, sources, skills and instructions are off, and commands that would need a question are refused. --trust trusts it.')

  const model = args.model === undefined ? null : findModel(choicesOf(connections), args.model)
  if (model && !model.found) throw new UsageError(model.near.length ? `Several models fit "${args.model}": ${model.near.slice(0, 5).map((one) => one.model).join(', ')}.` : `No model here is called "${args.model}". nexgile config shows them all.`)
  const sources = await sourcesNamed(api, workspaceId, args.sources)
  let id: string
  if (args.resume !== undefined) {
    id = await chatFor(here, args.resume)
    if (args.mode) await api.sessionCommand(id, { type: 'setPermissionMode', mode: args.mode })
    if (args.thinking) await api.sessionCommand(id, { type: 'setThinkingLevel', level: args.thinking })
    if (args.maxCostUsd !== undefined) await api.sessionCommand(id, { type: 'setCostLimit', usd: args.maxCostUsd })
    if (model?.found) await api.setSessionModel(id, workspaceId, model.found.model, model.found.connection)
    // Beside those that the chat has
    if (sources.length) await api.sessionCommand(id, { type: 'setSources', sourceSlugs: [...new Set([...(await api.getSessionMessages(id))?.enabledSourceSlugs ?? [], ...sources])] })
  } else {
    const settings = await api.getWorkspaceSettings(workspaceId)
    const wanted: CreateSessionOptions = {
      workingDirectory: here.folder,
      unattended: true,
      ...(args.mode ? { permissionMode: args.mode } : {}),
      ...(args.thinking ? { thinkingLevel: args.thinking } : {}),
      ...(args.maxCostUsd !== undefined ? { costLimitUsd: args.maxCostUsd } : {}),
      ...(model?.found ? { model: model.found.model, llmConnection: model.found.connection } : {}),
      ...(sources.length ? { enabledSourceSlugs: [...new Set([...settings?.enabledSourceSlugs ?? [], ...sources])] } : {}),
      ...(settings?.codingMode === undefined ? { codingMode: true } : {}),
    }
    id = (await api.createSession(workspaceId, wanted)).id
  }
  // The key of the model is for the model. A command that prints its environment would write it into the log of a build server
  const env = withoutTakenKeys(here.configDir, here.env)
  await engine.invoke(RPC_CHANNELS.terminalProgram.SHELL, id, env, { endsWithClient: true, answerReader: output.isTerminal && !args.isJson ? 'person' : 'program', ...(args.maxSteps ? { maxSteps: args.maxSteps } : {}) })
  try {
    return await print({ engine, chatId: id, given, isJson: args.isJson, out: output.out, note, signal: stop.signal })
  } finally {
    // A chat that was there before is not this run's to delete
    if (!args.isKept && args.resume === undefined) await api.deleteSession(id).catch(() => {})
  }
}

/** The chat that `--resume` or `--continue` names. */
export async function chatFor(here: Here, wanted: string | true): Promise<string> {
  const rows = chatOptions(await here.engine.api.getSessions(), { folder: here.folder, now: Date.now() })
  if (wanted === true) {
    const newest = rows.find((row) => row.isHere)
    if (!newest) throw new UsageError('There is no chat of this folder yet.')
    return newest.id
  }
  const found = findChat(rows, wanted)
  if ('id' in found) return found.id
  throw new UsageError(found.near.length ? `Several chats fit "${wanted}":\n${found.near.slice(0, 8).map((row) => `  ${row.id}  ${row.label}`).join('\n')}` : `No chat here is called "${wanted}". nexgile sessions shows them.`)
}
