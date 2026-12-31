/** `bun run connection:prove slack-bot`, `teams-bot` and `telegram-bot`: checks a bot in a real chat program, with whoever sits in front of the terminal (RDY-3). */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { copyOf, type LeftBehind } from '@nexgile/agent-connectors/proof'
import { ChannelProblem } from '../../../packages/agent-runtime/src/channels/index.ts'
import type { OpenNetwork } from '../../../packages/agent-runtime/src/http/index.ts'
import { CannotSignIn } from '../cannot-sign-in.ts'
import type { Journals } from '../journal.ts'
import { progress, sayLeft, shownAs, stopper, things, writeDown } from '../screen.ts'
import { NobodyThere, type Terminal } from '../terminal.ts'
import { type Bot, CHAT_PROGRAMS, type ChatProgram, teamsAppFile } from './bots.ts'
import { ChatCheck, type Person } from './chat-check.ts'
import { CHAT_COPIES } from './copies/index.ts'
import { type Door, openDoor } from './door.ts'

export interface ChatCommand {
  id: string
  terminal: Terminal
  network: OpenNetwork
  journals: Journals
  folder: string
  repository: string
  address: string | undefined
  port: number
  madeUp: string | undefined
  isCleanUp: boolean
}

export async function proveChat(command: ChatCommand): Promise<number> {
  const { id, terminal, madeUp } = command
  const program = CHAT_PROGRAMS[id]!
  const address: string | null = await addressOf(program, command)
  const door = address === null ? null : opened(command.port)
  const over = new AbortController()
  const files = new Set<string>()
  try {
    if (madeUp === undefined) terminal.say(`\n${program.setUp({ address }).words}\n`)
    const given = await fieldsOf(program, address, terminal)
    if (id === 'teams-bot') {
      given.knowsPeople = (await terminal.yes('Has an administrator allowed in Microsoft Entra that the bot knows who is signed in to Teams?')) ? 'yes' : ''
      const file = join(command.folder, 'nexgile-check-teams-app.zip')
      mkdirSync(command.folder, { recursive: true })
      writeFileSync(file, teamsAppFile(given, address!, new Date()))
      files.add(file)
      terminal.say(`Is the bot not in Teams yet? Open "Apps" there, "Manage your apps", "Upload an app", and take this file: ${file}`)
    }
    return await proveBot({ ...command, program, address, door, given, over: over.signal, files })
  } finally {
    over.abort()
    await door?.stop()
    for (const file of files) rmSync(file, { force: true })
  }
}

async function addressOf(program: ChatProgram, { address, port, madeUp, terminal }: ChatCommand): Promise<string | null> {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new CannotSignIn('The port is a number from 1 to 65535.')
  if (address === undefined && !program.needsAddress) return null
  if (address === undefined && madeUp !== undefined) return `http://127.0.0.1:${port}/events`
  if (address === undefined) terminal.say(`${program.name} brings its messages only to an https address. Let a tunnel lead from such an address to port ${port} of this machine, for example with "Forward a Port" in Visual Studio Code, and make it public there.`)
  const said = address ?? (await terminal.ask('That address:'))
  const url = URL.canParse(said) ? new URL(said) : null
  if (url === null || (madeUp === undefined && url.protocol !== 'https:')) throw new CannotSignIn('The address begins with "https://".')
  return url.href
}
function opened(port: number): Door {
  try {
    return openDoor(port)
  } catch {
    throw new CannotSignIn(`Something else listens on port ${port} of this machine. Name another one with --port.`)
  }
}

async function fieldsOf(program: ChatProgram, address: string | null, terminal: Terminal): Promise<Record<string, string>> {
  const given: Record<string, string> = {}
  for (const { name, title, isSecret, problem, mayBeEmpty } of program.fields({ address })) {
    // one of the two proves the bot
    if (name === 'secret' && given.certificate) continue
    for (;;) {
      const value = await terminal.ask(`${title}${isSecret ? ' (it is not shown)' : ''}:`, { hidden: isSecret === true })
      const wrong = value === '' ? (mayBeEmpty ? null : 'It is needed.') : problem?.(value) ?? null
      if (wrong === null) {
        given[name] = value
        break
      }
      terminal.say(wrong)
    }
  }
  return given
}

/** What a chat program says before the check has begun, and what to do then. */
const PROBLEMS: Readonly<Record<string, string>> = {
  used_elsewhere: 'This bot sends its messages to another address already, so somebody uses it. Take a bot that is there for tests.',
  address_leads_elsewhere: 'The address does not lead to this command. Is the tunnel open, public, and does it lead to the right port?',
  no_line: 'Slack opens no line to the bot. Is "Socket Mode" switched on in the settings of the app?',
  certificate_not_usable: 'The file has no certificate with its key in it, as PEM.',
}
const sayProblem = (program: ChatProgram, { code, word }: ChannelProblem): string =>
  PROBLEMS[word] ?? (code === 'login' ? `${program.name} does not take this login (${word}).` : code === 'away' ? `${program.name} does not answer.` : `${program.name} says no (${word}).`)
async function orSays<T>(program: ChatProgram, work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    throw error instanceof ChannelProblem ? new CannotSignIn(sayProblem(program, error)) : error
  }
}

async function proveBot({ id, program, address, door, given, over, files, terminal, network, journals, folder, repository, madeUp, isCleanUp }: Omit<ChatCommand, 'address'> & { program: ChatProgram; address: string | null; door: Door | null; given: Record<string, string>; over: AbortSignal; files: Set<string> }): Promise<number> {
  let check: ChatCheck | undefined
  const old = journals.leftOf(id)
  const before = old.flatMap(({ settings }) => (typeof settings.address === 'string' ? [settings.address] : []))
  const bot: Bot = await orSays(program, program.open(given, {
    fetch: network.fetch, socket: network.socket, now: () => new Date(), ...(madeUp !== undefined && { madeUp }), address, door, before,
    hears: { heard: (heard) => check?.heard(heard), took: (ms) => check?.took(ms) },
  }))
  const { bot: name, place } = await orSays(program, bot.about())
  for (const one of old.filter(({ account }) => account.id !== bot.id)) terminal.say(`An earlier check has left ${things(one.made.length)} of the bot "${one.account.name}". Sign in with that bot to take ${one.made.length === 1 ? 'it' : 'them'} away.`)
  const ours = old.filter(({ account }) => account.id === bot.id)
  if (isCleanUp && ours.length === 0) {
    terminal.say(`The bot "${name}" has nothing of an earlier check.`)
    return 0
  }

  terminal.say(`\nThis bot in ${program.name} is "${shownAs(name)}"${place === null ? '' : `, in ${shownAs(place)}`}.`)
  if (!isCleanUp) terminal.say('The check writes in its name to you, and takes that away again. You need the chat program open beside this window. Take a bot that is there for tests, and never one with which people talk.')
  if ((await terminal.ask('Is it there for tests? Then type its name:')) !== shownAs(name)) {
    terminal.say('That is not its name, so the check does not begin. Nothing was changed.')
    return 2
  }

  const stop = stopper(terminal, id)
  const person: Person = {
    does(words) {
      let isDone = false
      terminal.say(`\n${words}`)
      const left = terminal.ask('(Enter alone leaves it out)').then(() => {}, (error: unknown) => {
        if (!(error instanceof NobodyThere)) throw error
        if (!isDone) stop.now()
      })
      return { left, done: () => { isDone = true; terminal.leave() } }
    },
    yes: (words) => terminal.yes(`\n${words}`).catch(() => { stop.now(); return false }),
  }
  const checkOf = async (number: number, journal: ConstructorParameters<typeof ChatCheck>[0]['journal']): Promise<ChatCheck> => new ChatCheck({
    id, program, bot, number, person, signal: stop.signal, tell: progress(terminal).tell, copy: copyOf(await CHAT_COPIES[id]!()), knowsPeople: given.knowsPeople === 'yes',
    journal: { write: async (made) => { stop.made = made; await journal.write(made) } },
    gives(file, bytes) {
      const at = join(folder, file)
      mkdirSync(folder, { recursive: true })
      writeFileSync(at, bytes)
      files.add(at)
      return at
    },
  })
  try {
    let left: LeftBehind[] = []
    for (const kept of ours) {
      terminal.say(`An earlier check has left ${things(kept.made.length)} here. That goes first.`)
      const more = await (await checkOf(kept.number, journals.goOn(kept))).takenAway(kept.made)
      if (more.every(({ isForGood }) => isForGood)) journals.forget(kept)
      left.push(...more)
    }
    if (isCleanUp || stop.signal.aborted) return sayLeft(terminal, left) ? 1 : 0

    const journal = journals.begin({ system: id, account: { id: bot.id, name }, settings: { address } })
    check = await checkOf(journal.number, journal)
    terminal.say(`\nIt begins, as "${check.mark}". Ctrl+C stops it, and what it has made is taken away.\n`)
    if (address !== null) await check.keepsAddress()
    await orSays(program, bot.hear(check.take, over)).catch(async (error: unknown) => {
      if ((await check!.takenAway(check!.stands)).length === 0) journal.end()
      throw error
    })
    const report = await check.run()
    if (report.left.every(({ isForGood }) => isForGood)) journal.end()
    left = [...left, ...report.left]
    const isOdd = writeDown({ report, name: `A bot in ${program.name}`, way: 'with the login of a bot', isMadeUp: madeUp !== undefined, left, terminal, folder, repositoryTests: join(repository, 'scripts/connection-prove/__tests__/found') })
    return stop.signal.aborted ? 130 : isOdd ? 1 : 0
  } finally {
    stop.end()
  }
}
