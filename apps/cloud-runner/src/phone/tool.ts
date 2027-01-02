/**
 * What the agents do with the workspace's phones (MCH-8): the commands of `phone_tool`, with the words of `browser_tool` where they mean the same. A command that
 * acts is a step of the walk, and the panel counts how many of them did what they were to do.
 */
import { setTimeout as pause } from 'node:timers/promises'
import { PASSWORD_FILL_MARKER, PASSWORD_TEXT_MARKER, splitBatchCommands, tokenizeCommand } from '@nexgile/shared/agent/browser-command-line'
import { setPhoneToolOffered, type PhoneToolAnswer, type PhoneToolCall, type PhoneToolChat, type PhoneToolHost } from '@nexgile/shared/agent/phone-tool'
import type { FilmDeed } from '@nexgile/shared/computer-use/types'
import type { SessionManager } from '@nexgile/server-core/sessions'
import { ANDROID_SYSTEMS, isAndroid, isPhoneSystem, phoneAction, PHONE_SYSTEMS, type PhoneSystem } from '@nexgile/shared/protocol'
import type { LogLevel, PhoneDevice } from './device.ts'
import type { Phone } from './phone.ts'
import type { WorkspacePhones } from './phones.ts'
import { screenshotOf } from './screenshot.ts'
import { found, lineOf, middleOf, sameElement, type PhoneElement, type PhoneScreen } from './tree.ts'

/** A start is waited for this long; the next call goes on waiting. */
const START_WAIT_MS = 4 * 60_000
const WAIT = { usualMs: 10_000, mostMs: 120_000, stepMs: 400 } as const
/** A phone draws what a touch did before the agent looks. */
const SETTLE_MS = 400
/** An app that ends right after it was opened did not start. */
const OPENED_MS = 2_500
const LOG = { usual: 50, most: 500 } as const
/** Of a scroll, as a part of the screen. */
const SCROLL_PART = 0.5
const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']
/** An iPhone's app may have a hyphen in its name. */
const PACKAGE = /^[a-z][\w-]*(\.[\w-]+)+$/i

const help = (isIphone: boolean) => `phone_tool commands. The words are those of browser_tool where they mean the same. Several in one call are parted by ";" and run in their order until one fails.

Start and end
  start ${isIphone ? '                              ' : '[android-15|android-11]       '} start this chat's phone, or go on waiting for it (30 to 60 seconds; the first time in a workspace some minutes)
  stop                                 end it; its apps and what they keep are there again at the next start
  reset                                end it and empty it: the next start is that of a new phone

Apps
  install <${isIphone ? 'folder.app>                 ' : 'file.apk>                   '} install an app that you built, or its new version${isIphone ? ' (built for the simulator)' : ''}
  open <package|address>               open an app by its package's name, or an address in the app that takes it
  close <package>                      end an app
  clear <package>                      empty what an app keeps, as after a fresh install
  uninstall <package>
  console [lines] [debug|info|warn|error] [--app <package>]    the phone's log, newest last

See
  snapshot                             the parts of the screen, each with a ref such as @e5
  find <words>                         only the parts whose role, name, value or id have all these words
  screenshot [--annotated]             a picture of the screen; --annotated writes the refs into it
  wait text <words> [ms]  |  wait gone <words> [ms]  |  wait app <package> [ms]

Do
  click <ref> | click-at <x> <y>       touch once
  hold <ref>                           touch for long
  fill <ref> <text>                    replace what is in a field
  type <text>                          type where the cursor is
  key <Enter|Backspace|Tab|...>
  scroll <up|down|left|right> [ref]    see more in that direction
  drag <x1> <y1> <x2> <y2>
  ${isIphone ? 'home | recents' : 'back | home | recents'}

The phone
  turn                                 onto its side, or upright again
${isIphone ? '' : '  network-state <online|offline>       no network, as in flight mode\n'}  emulate-media --color-scheme <light|dark>
  language <de-DE|...>
  place <latitude> <longitude>         where it is on the map

Film
  start-film                           film what it shows from now on
  stop-film                            keep the film; it stands under your answer`
export const PHONE_TOOL_HELP = help(false)
/** On a Mac (MCH-11): an app is named by its bundle identifier there, which looks as a package's name does. */
export const IPHONE_TOOL_HELP = help(true)

/** The sessions' `phone_tool` is these phones; it is offered while one can start here, or could once the licence is accepted. */
export function offerPhoneTool(phones: WorkspacePhones, sessions: Pick<SessionManager, 'setPhoneToolHost'>, scale = 1): void {
  sessions.setPhoneToolHost(new PhoneTool(phones, scale))
  const look = () => setPhoneToolOffered(['licence', 'ready'].includes(phones.state().status))
  phones.onState(look)
  look()
}

/** What a step was, for a film. None of them says what was typed. */
const DEEDS: Readonly<Record<string, FilmDeed | ((words: readonly string[]) => FilmDeed)>> = {
  click: 'click', 'click-at': 'click', hold: 'hold', fill: 'type', type: 'type', key: 'press', scroll: 'scroll', drag: 'drag', back: 'back', home: 'home', recents: 'recents', open: 'open',
  turn: 'turn', 'network-state': ([state]) => (state === 'offline' ? 'offline' : 'online'), 'emulate-media': words => (words.includes('dark') ? 'dark' : 'light'), language: 'language', place: 'place',
}

/** Steps that go to a place or to whatever has the cursor. One that names a part of the screen looks for that part first. */
const BLIND = new Set(['click-at', 'drag', 'type', 'key'])
const CHANGED_HANDS = 'A person had the phone since your last step, so what it shows may be another now.'

interface Turn {
  phone: Phone
  device: PhoneDevice
  chat: PhoneToolChat
  sessionId: string
}

type Said = string | { text: string; picture?: PhoneToolAnswer['picture']; film?: PhoneToolAnswer['film'] }

const needNumber = (word: string | undefined, name: string): number => {
  const value = Number(word)
  if (word === undefined || word === '' || !Number.isFinite(value)) throw new Error(`${name} is missing or is no number.`)
  return value
}
const needWord = (word: string | undefined, example: string): string => {
  if (!word?.trim()) throw new Error(`Something is missing. Example: ${example}`)
  return word.trim()
}
const needPackage = (word: string | undefined, example: string): string => {
  const name = needWord(word, example)
  if (!PACKAGE.test(name)) throw new Error(`"${name}" is no package's name. Example: ${example}`)
  return name
}

export class PhoneTool implements PhoneToolHost {
  /** What each chat's agent saw last: its refs mean the parts of that screen. */
  private readonly seen = new Map<string, { phone: Phone; screen: PhoneScreen }>()
  /** Chats whose phone a person had since their agent looked last. */
  private readonly changed = new Set<string>()

  constructor(private readonly phones: WorkspacePhones, private readonly scale = 1) {}

  private get help(): string {
    return this.phones.facts()?.isIphone ? IPHONE_TOOL_HELP : PHONE_TOOL_HELP
  }

  release(sessionId: string): void {
    this.phones.agentLeft(sessionId)
  }

  messageFrom(sessionId: string, from: string | undefined): void {
    this.phones.messageFrom(sessionId, from)
  }

  async run(sessionId: string, { command, phone }: PhoneToolCall, chat: PhoneToolChat): Promise<PhoneToolAnswer> {
    const answer: PhoneToolAnswer = { text: '' }
    const said: string[] = []
    let commands: string[][]
    try {
      commands = Array.isArray(command) ? [command.map(String)] : splitBatchCommands(command.trim()).map(tokenizeCommand)
    } catch (error) {
      return { text: error instanceof Error ? error.message : String(error), isError: true }
    }
    if (commands.length === 0 || commands.every(words => words.length === 0)) return { text: this.help }
    for (const [i, words] of commands.entries()) {
      if (!chat.goOn()) {
        said.push('The turn was stopped, so the rest was not done.')
        break
      }
      try {
        const one = await this.one(sessionId, words, phone, chat)
        if (typeof one === 'string') said.push(one)
        else {
          said.push(one.text)
          if (one.picture) answer.picture = one.picture
          if (one.film) answer.film = one.film
        }
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error)
        const left = commands.length - i - 1
        said.push(`${words[0]}: ${why}${left > 0 ? ` The ${left === 1 ? 'command' : `${left} commands`} after it ${left === 1 ? 'was' : 'were'} not done.` : ''}`)
        answer.isError = true
        break
      }
    }
    answer.text = said.join('\n\n')
    return answer
  }

  private async one(sessionId: string, words: string[], id: string | undefined, chat: PhoneToolChat): Promise<Said> {
    const [verb = '', ...rest] = words
    const name = verb.toLowerCase()
    if (name === 'help' || name === '--help' || name === '-h') return this.help
    if (name === 'start') return this.start(sessionId, rest[0], chat)
    if (name === 'stop') {
      this.phones.stopFor(sessionId, id)
      return 'The phone is ended. Its apps and what they keep are there again at the next start.'
    }
    if (name === 'reset') {
      const system = this.phones.forgetFor(sessionId, id)
      return `The phone is ended and emptied: the next start is that of a new ${PHONE_SYSTEMS[system].name}.`
    }
    const run = this.commands[name]
    if (!run) throw new Error(`There is no such command. ${this.help}`)
    const phone = this.phones.phoneFor(sessionId, id)
    if (!phone.running && !await this.phones.ready(phone.id, START_WAIT_MS * this.scale, chat.goOn)) return this.waiting(phone)
    const { handedBack } = await phone.surface.forAgent(sessionId, chat.goOn, async () => undefined)
    const device = phone.running
    if (!device) throw new Error('The phone ended.')
    const turn: Turn = { phone, device, chat, sessionId }
    if (handedBack) this.changed.add(sessionId)
    if (BLIND.has(name) && this.changed.has(sessionId)) throw new Error(`${CHANGED_HANDS} Nothing was done: run snapshot or screenshot first, then go on from what it shows.`)
    const note = handedBack ? `${CHANGED_HANDS}\n` : ''
    const deed = DEEDS[name]
    if (deed) phone.surface.films?.acted(sessionId, { did: typeof deed === 'function' ? deed(rest) : deed, ...(phone.app ? { app: phone.app } : {}), ...this.nameFor(turn, name, rest), at: Date.now() })
    try {
      const said = await run(turn, rest)
      if (deed || name === 'install') phone.acted()
      if (deed) phone.walked(true)
      return typeof said === 'string' ? note + said : { ...said, text: note + said.text }
    } catch (error) {
      if (deed) phone.walked(false)
      // A phone that ended under a step says why it did
      if (!phone.running) throw new Error(`The phone ended. ${phone.over().reason ?? ''}`.trim())
      throw error
    }
  }

  /** What a step was done to, as a film's list names it. */
  private nameFor(turn: Turn, name: string, rest: readonly string[]): { what?: string; app?: string } {
    if (name === 'open') return rest[0] ? { app: rest[0] } : {}
    if (name === 'click' || name === 'hold' || name === 'fill') {
      const element = this.seen.get(turn.sessionId)?.screen.elements.find(({ ref }) => ref === rest[0])
      return element?.name ? { what: element.name } : {}
    }
    return (name === 'key' || name === 'language' || name === 'place') && rest.length > 0 ? { what: rest.join(', ') } : {}
  }

  // -- Start -------------------------------------------------------------------------------

  private async start(sessionId: string, wanted: string | undefined, chat: PhoneToolChat): Promise<string> {
    if (wanted !== undefined && !isPhoneSystem(wanted)) throw new Error(`There is no phone "${wanted}". There are ${Object.keys(this.phones.facts()?.isIphone ? { iphone: true } : ANDROID_SYSTEMS).join(' and ')}.`)
    const { id, isNew } = this.phones.startFor(sessionId, wanted as PhoneSystem | undefined)
    const phone = await this.phones.ready(id, START_WAIT_MS * this.scale, chat.goOn)
    if (!phone) return this.waiting(this.phones.phoneFor(sessionId, id))
    const { width, height } = phone.running!.size
    return `${PHONE_SYSTEMS[phone.system].name} ${isNew ? 'has started' : 'runs'} as ${id}, ${width} x ${height} pixels. The person sees it in the Phone panel. ${isAndroid(phone.system) ? `Commands of this workspace reach it with adb (serial ${serialOf(id)}); it reaches the workspace's servers at 10.0.2.2 and their port.` : 'It reaches the workspace\'s servers at localhost and their port, and nothing beyond this Mac.'}`
  }

  private waiting(phone: Phone): string {
    const { status, percent } = phone.state(this.phones.fetchingOf(phone.id))
    return status === 'fetching'
      ? `The Android tools are on their way into this workspace (${percent ?? 0} %). This happens once. Run \`start\` again to go on waiting, or do something else meanwhile.`
      : 'The phone still starts. Run `start` again to go on waiting.'
  }

  // -- See ---------------------------------------------------------------------------------

  private async look(turn: Turn): Promise<PhoneScreen> {
    const screen = await turn.device.screen()
    this.seen.set(turn.sessionId, { phone: turn.phone, screen })
    this.changed.delete(turn.sessionId)
    return screen
  }

  private readonly snapshot = async (turn: Turn): Promise<string> => {
    const screen = await this.look(turn)
    if (screen.elements.length === 0) return `${headOf(screen, turn)}\nThe app says nothing of what it shows: take a screenshot, and use click-at.`
    return `${headOf(screen, turn)}\n${screen.elements.map(lineOf).join('\n')}`
  }

  private readonly find = async (turn: Turn, words: string[]): Promise<string> => {
    const question = needWord(words.join(' '), 'find sign in')
    const screen = await this.look(turn)
    const matches = found(screen, question)
    return matches.length === 0 ? `Nothing on the screen has "${question}". Run snapshot to see all of it.` : `${headOf(screen, turn)}\n${matches.map(lineOf).join('\n')}`
  }

  private readonly screenshot = async (turn: Turn, words: string[]): Promise<Said> => {
    const isAnnotated = words.some(word => word === '--annotated' || word === '-a')
    const screen = isAnnotated ? await this.look(turn) : null
    const pixels = await turn.device.picture()
    const jpeg = await screenshotOf(pixels, screen?.elements ?? [])
    this.changed.delete(turn.sessionId)
    return {
      text: `Screenshot of the phone, ${pixels.width} x ${pixels.height} pixels: x and y of click-at are places in it.${screen ? `\n${screen.elements.filter(({ takesTouch }) => takesTouch).map(lineOf).join('\n')}` : ''}`,
      picture: { data: jpeg.toString('base64'), mimeType: 'image/jpeg' },
    }
  }

  private readonly wait = async (turn: Turn, words: string[]): Promise<string> => {
    const [what = '', ...rest] = words
    const last = rest.at(-1)
    const limitMs = rest.length > 1 && /^\d+$/.test(last!) ? Math.min(WAIT.mostMs, Number(rest.pop())) : WAIT.usualMs
    const question = needWord(rest.join(' '), 'wait text "Signed in" 8000')
    if (!['text', 'gone', 'app'].includes(what)) throw new Error('Wait for what? Example: wait text "Signed in", wait gone Loading, wait app com.example.notes')
    const until = Date.now() + limitMs * this.scale
    for (;;) {
      const screen = await this.look(turn)
      const isThere = what === 'app' ? screen.app === question : found(screen, question).length > 0
      if (isThere !== (what === 'gone')) return what === 'gone' ? `"${question}" is gone.` : what === 'app' ? `${question} is in front.` : `"${question}" is there:\n${found(screen, question).map(lineOf).join('\n')}`
      if (Date.now() >= until || !turn.chat.goOn()) throw new Error(`${what === 'gone' ? `"${question}" was still there` : `"${question}" did not come`} within ${limitMs} ms. ${headOf(screen, turn)}`)
      await pause(WAIT.stepMs * this.scale)
    }
  }

  // -- Do -------------------------------------------------------------------------------------

  /** Where the part that the agent means is now. */
  private async part(turn: Turn, ref: string | undefined, example: string): Promise<PhoneElement> {
    const wanted = needWord(ref, example)
    if (!/^@e\d+$/.test(wanted)) throw new Error(`"${wanted}" is no ref. Example: ${example}. Refs come from snapshot and find.`)
    const before = this.seen.get(turn.sessionId)
    if (!before || before.phone !== turn.phone || !before.screen.elements.some(element => element.ref === wanted)) throw new Error(`There is no ${wanted} on the screen that you saw last. Run snapshot first.`)
    const now = await turn.device.screen()
    const element = sameElement(before.screen, wanted, now)
    if (!element) {
      this.seen.set(turn.sessionId, { phone: turn.phone, screen: now })
      throw new Error(`${wanted} is not there any more, so nothing was touched. The screen shows this now:\n${headOf(now, turn)}\n${now.elements.map(lineOf).join('\n')}`)
    }
    if (element.isDisabled) throw new Error(`${lineOf(element).trim()} is disabled, so nothing was touched.`)
    return element
  }

  private async touch(turn: Turn, ref: string | undefined, isLong: boolean): Promise<string> {
    const element = await this.part(turn, ref, isLong ? 'hold @e5' : 'click @e5')
    const { x, y } = middleOf(element.box)
    await turn.device.tap(x, y, { isLong })
    await pause(SETTLE_MS * this.scale)
    return `${isLong ? 'Held' : 'Touched'} ${lineOf(element).trim()} at ${x}, ${y}.`
  }

  private readonly click = (turn: Turn, [ref]: string[]): Promise<string> => this.touch(turn, ref, false)
  private readonly hold = (turn: Turn, [ref]: string[]): Promise<string> => this.touch(turn, ref, true)

  private readonly clickAt = async (turn: Turn, [x, y]: string[]): Promise<string> => {
    const at = this.place(turn, x, y)
    await turn.device.tap(at.x, at.y)
    await pause(SETTLE_MS * this.scale)
    return `Touched ${at.x}, ${at.y}.`
  }

  private place(turn: Turn, x: string | undefined, y: string | undefined): { x: number; y: number } {
    const at = { x: Math.round(needNumber(x, 'x')), y: Math.round(needNumber(y, 'y')) }
    const { width, height } = turn.device.size
    if (at.x < 0 || at.y < 0 || at.x >= width || at.y >= height) throw new Error(`${at.x}, ${at.y} is not on the screen, which has ${width} x ${height} pixels.`)
    return at
  }

  private readonly fill = async (turn: Turn, [ref, ...words]: string[]): Promise<string> => {
    const text = words.join(' ')
    const element = await this.part(turn, ref, 'fill @e5 Berlin')
    if (element.role !== 'textbox') throw new Error(`${lineOf(element).trim()} is no field to type in.`)
    const { x, y } = middleOf(element.box)
    await turn.device.tap(x, y)
    await pause(SETTLE_MS * this.scale)
    await turn.device.clearField((element.isPassword ? 64 : element.value?.length ?? 0) + 2)
    await turn.device.type(text)
    await pause(SETTLE_MS * this.scale)
    if (element.isPassword) return `${PASSWORD_FILL_MARKER} ${ref}`
    const now = sameElement({ ...EMPTY, elements: [element] }, element.ref, await turn.device.screen())
    if (now && (now.value ?? '') !== text.replace(/\s+/g, ' ').trim()) return `Typed into ${element.ref}, and it holds ${JSON.stringify(now.value ?? '')} now.`
    // Once it has the cursor a field's own name can be known that was not before
    return `Filled ${lineOf({ ...element, name: now?.name || element.name, value: text, isPerhapsHint: undefined }).trim()}.`
  }

  private readonly type = async (turn: Turn, words: string[]): Promise<string> => {
    const text = words.join(' ')
    if (!text) throw new Error('Something is missing. Example: type Hello')
    const focused = (await turn.device.screen()).elements.find(({ isFocused, role }) => isFocused && role === 'textbox')
    if (!focused) throw new Error('No field has the cursor, so nothing was typed. Touch the field first, or use fill.')
    await turn.device.type(text)
    await pause(SETTLE_MS * this.scale)
    return focused.isPassword ? PASSWORD_TEXT_MARKER : `Typed ${text.length} characters into ${JSON.stringify(focused.name || focused.id || 'the field')}.`
  }

  private readonly key = async (turn: Turn, [name]: string[]): Promise<string> => {
    await turn.device.key(needWord(name, 'key Enter'))
    await pause(SETTLE_MS * this.scale)
    return `Pressed ${name}.`
  }

  private readonly scroll = async (turn: Turn, [direction = '', ref]: string[]): Promise<string> => {
    const towards = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[direction]
    if (!towards) throw new Error('Scroll where? Example: scroll down')
    const { width, height } = turn.device.size
    const box = ref ? (await this.part(turn, ref, 'scroll down @e3')).box : { left: 0, top: 0, right: width, bottom: height }
    const { x, y } = middleOf(box)
    const by = { x: ((box.right - box.left) * SCROLL_PART * towards[0]!) / 2, y: ((box.bottom - box.top) * SCROLL_PART * towards[1]!) / 2 }
    await turn.device.drag(x - by.x, y - by.y, x + by.x, y + by.y)
    await pause(SETTLE_MS * this.scale)
    return `Scrolled ${direction}.`
  }

  private readonly drag = async (turn: Turn, [x1, y1, x2, y2]: string[]): Promise<string> => {
    const [from, to] = [this.place(turn, x1, y1), this.place(turn, x2, y2)]
    await turn.device.drag(from.x, from.y, to.x, to.y)
    await pause(SETTLE_MS * this.scale)
    return `Dragged from ${from.x}, ${from.y} to ${to.x}, ${to.y}.`
  }

  private async act(turn: Turn, asked: unknown, done: string, example: string): Promise<string> {
    const action = phoneAction(asked)
    if (!action) throw new Error(`The phone cannot do this. Example: ${example}`)
    return (await turn.phone.act(action)) ?? done
  }

  private readonly back = (turn: Turn): Promise<string> => this.act(turn, { do: 'back' }, 'Went back.', 'back')
  private readonly home = (turn: Turn): Promise<string> => this.act(turn, { do: 'home' }, 'The start screen is in front.', 'home')
  private readonly recents = (turn: Turn): Promise<string> => this.act(turn, { do: 'recents' }, 'The list of open apps is in front.', 'recents')
  private readonly turn = async (turn: Turn): Promise<string> => {
    await this.act(turn, { do: 'turn' }, '', 'turn')
    const { width, height } = turn.device.size
    return `The phone is held ${width > height ? 'on its side' : 'upright'}: ${width} x ${height} pixels.`
  }
  private readonly network = (turn: Turn, [state = '']: string[]): Promise<string> =>
    this.act(turn, { do: 'network', on: state === 'online' ? true : state === 'offline' ? false : null }, state === 'offline' ? 'The phone has no network now.' : 'The phone has its network again.', 'network-state offline')
  private readonly media = (turn: Turn, words: string[]): Promise<string> => {
    const scheme = words[words.indexOf('--color-scheme') + 1]
    return this.act(turn, { do: 'dark', on: scheme === 'dark' ? true : scheme === 'light' ? false : null }, `The phone shows ${scheme} colours.`, 'emulate-media --color-scheme dark')
  }
  private readonly language = (turn: Turn, [tag = '']: string[]): Promise<string> => this.act(turn, { do: 'language', language: tag }, `The phone speaks ${tag} now. Android started again for it, and the app that was in front is open again from its beginning.`, 'language de-DE')
  private readonly placeOnMap = (turn: Turn, [latitude, longitude]: string[]): Promise<string> =>
    this.act(turn, { do: 'place', latitude: needNumber(latitude, 'The latitude'), longitude: needNumber(longitude, 'The longitude') }, `The phone is at ${latitude}, ${longitude} now.`, 'place 52.52 13.405')

  // -- Apps --------------------------------------------------------------------------------------

  private readonly install = async (turn: Turn, words: string[]): Promise<string> => {
    const path = needWord(words.join(' '), isAndroid(turn.phone.system) ? 'install app/build/outputs/apk/debug/app-debug.apk' : 'install build/Debug-iphonesimulator/Notes.app')
    const file = turn.chat.fileOf(path)
    if (!file) throw new Error(`There is no file ${path} in this chat's folders that you may read.`)
    if (!turn.device.installs.ending.test(file)) throw new Error(turn.device.installs.hint)
    const started = Date.now()
    const { app } = await turn.device.install(file)
    const seconds = Math.max(1, Math.round((Date.now() - started) / 1000))
    if (app) turn.phone.wasInstalled(app, seconds)
    return app ? `Installed ${app} in ${seconds} s. Open it with \`open ${app}\`.` : 'Installed. This version was on the phone before.'
  }

  private readonly open = async (turn: Turn, [what]: string[]): Promise<string> => {
    const wanted = needWord(what, 'open com.example.notes')
    if (/^[a-z][\w+.-]*:/i.test(wanted)) {
      await turn.device.openAddress(wanted)
      await pause(SETTLE_MS * this.scale)
      return `Opened ${wanted}.`
    }
    const app = needPackage(wanted, 'open com.example.notes')
    await turn.device.open(app)
    await pause(OPENED_MS * this.scale)
    if (await turn.device.isRunning(app)) return `Opened ${app}.`
    const why = await turn.device.crash(app)
    throw new Error(`${app} ended right after it was opened.${why ? ` Its last words:\n${why}` : ' Read `console 100 error`.'}`)
  }

  private readonly close = async (turn: Turn, [app]: string[]): Promise<string> => {
    await turn.device.close(needPackage(app, 'close com.example.notes. To end the phone: stop'))
    return `Ended ${app}.`
  }
  private readonly clear = async (turn: Turn, [app]: string[]): Promise<string> => {
    await turn.device.clear(needPackage(app, 'clear com.example.notes'))
    return `${app} is as after a fresh install.`
  }
  private readonly uninstall = async (turn: Turn, [app]: string[]): Promise<string> => {
    await turn.device.uninstall(needPackage(app, 'uninstall com.example.notes'))
    return `Removed ${app}.`
  }

  private readonly console = async (turn: Turn, words: string[]): Promise<string> => {
    const at = words.indexOf('--app')
    const app = at === -1 ? undefined : needPackage(words[at + 1], 'console 50 error --app com.example.notes')
    const others = words.filter((_, i) => at === -1 || (i !== at && i !== at + 1))
    const lines = Math.min(LOG.most, Math.max(1, Number(others.find(word => /^\d+$/.test(word)) ?? LOG.usual)))
    const level = LEVELS.find(one => others.includes(one)) ?? 'info'
    const said = await turn.device.log({ lines, level, ...(app ? { app } : {}) })
    return said.length === 0 ? `The log has nothing${app ? ` of ${app}` : ''} from ${level} on.` : `The last ${said.length} lines${app ? ` of ${app}` : ''} from ${level} on:\n${said.join('\n')}`
  }

  // -- Film ----------------------------------------------------------------------------------------

  private readonly startFilm = async (turn: Turn): Promise<string> => {
    const { films } = turn.phone.surface
    if (!films) throw new Error('This workspace cannot make films.')
    await films.start(turn.sessionId)
    return 'The film runs: it keeps what the phone shows, a picture for each of your steps, and leaves out the time in which nothing moves. End it with stop-film.'
  }

  private readonly stopFilm = async (turn: Turn): Promise<Said> => {
    const film = await turn.phone.surface.films?.finish(turn.sessionId, turn.chat.filmFolder)
    if (!film) throw new Error('No film was running, so there is none. Begin one with start-film before the first step.')
    const pictures = film.steps.length
    return { text: `Kept ${film.video ? `a film of ${Math.round(film.video.seconds)} seconds` : 'no film (it could not be made)'} and ${pictures} ${pictures === 1 ? 'picture' : 'pictures'}. The person sees them under your answer; do not describe where the files are.`, film }
  }

  /** By the word of the agent. */
  private readonly commands: Readonly<Record<string, (turn: Turn, words: string[]) => Promise<Said>>> = {
    snapshot: this.snapshot, find: this.find, screenshot: this.screenshot, wait: this.wait,
    click: this.click, hold: this.hold, 'click-at': this.clickAt, fill: this.fill, type: this.type, key: this.key, scroll: this.scroll, drag: this.drag,
    back: this.back, home: this.home, recents: this.recents, turn: this.turn, 'network-state': this.network, 'emulate-media': this.media, language: this.language, place: this.placeOnMap,
    install: this.install, open: this.open, close: this.close, clear: this.clear, uninstall: this.uninstall, console: this.console, 'start-film': this.startFilm, 'stop-film': this.stopFilm,
  }
}

const EMPTY: PhoneScreen = { app: '', quarters: 0, elements: [] }
const serialOf = (id: string): string => `emulator-${5554 + (Number(id.slice(-1)) - 1) * 2}`
const headOf = (screen: PhoneScreen, { device }: Turn): string => `${screen.app || 'The phone'} is in front, ${device.size.width} x ${device.size.height} pixels.`
