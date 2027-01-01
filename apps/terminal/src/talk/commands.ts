/**
 * What a `/` can begin: the program's own commands, and all that the message box of the app knows (skills, command files, commands of
 * plugins, prompts of sources, `/compact`, `/goal` …). The engine carries out the second kind; those that open a card in the app are in
 * `app-commands.ts`.
 */
import { PERMISSION_MODE_PICKER_ORDER, type PermissionMode } from '@nexgile/shared/agent/mode-types'
import { THINKING_LEVELS, type ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { EDITOR_SLASH_COMMANDS, parseEditorCommand } from '@nexgile/shared/slash-commands/editor-commands'
import { PROMPT_SLASH_COMMANDS } from '@nexgile/shared/slash-commands/prompt-commands'
import type { McpPromptGroup, SessionCheckpoint } from '@nexgile/shared/protocol'
import { MODE_NAMES } from '../args'
import type { SentFiles } from '../chat/chat'
import { choicesOf, findModel, usable, type ModelChoice } from '../engine/models'
import { clean, wrap, type Line } from '../screen/text'
import { t } from '../words'
import { runAppCommand } from './app-commands'
import { showTrust } from './ask-parts'
import { chatOptions } from './chats'
import type { Option } from './dialog'
import { dollars } from './money'
import type { Talk } from './talk'

/** What only the one who shows can do. */
export interface Face {
  quit(): void
  /** Folds or unfolds the steps; false where nothing folds */
  toggleSteps(): boolean
  /** Into the clipboard of the computer that the person sits at */
  copy(text: string): boolean
  /** What `nexgile doctor` says */
  doctor(): Promise<Line[]>
}

export interface MenuItem {
  name: string
  description: string
  /** What may follow the name */
  hint?: string
}

interface OwnCommand extends MenuItem {
  /** Other names for it */
  also?: string[]
  run(talk: Talk, args: string, face: Face): unknown
}

const QUIET = { tone: 'quiet' } as const
const BOLD = { bold: true } as const

const MODE_DETAILS: Record<PermissionMode, string> = { ask: 'mode.askFullDesc', 'accept-edits': 'mode.acceptEditsDesc', safe: 'mode.exploreFullDesc', guarded: 'mode.guardedDesc', 'allow-all': 'mode.executeFullDesc' }

function pickMode(talk: Talk, args: string): unknown {
  // The short names of `--mode` as well as the words that the app shows
  const named = MODE_NAMES[args.toLowerCase()] ?? PERMISSION_MODE_PICKER_ORDER.find((mode) => t(`mode.${mode}`).toLowerCase() === args.toLowerCase())
  if (named) return choose(named)
  if (args) throw new Error(`There is no mode "${args}". There are: ${PERMISSION_MODE_PICKER_ORDER.map((mode) => t(`mode.${mode}`)).join(', ')}.`)
  talk.show({
    id: 'mode',
    body: () => [[{ text: 'What may the agent do without asking?', style: BOLD }]],
    options: PERMISSION_MODE_PICKER_ORDER.map((mode) => ({ label: t(`mode.${mode}`), detail: t(MODE_DETAILS[mode]), ...(mode === talk.mode ? { isCurrent: true } : {}), run: () => { talk.show(null); return choose(mode) } })),
    cancel: () => talk.show(null),
  })

  /** Everything without a question is never one key press away. */
  function choose(mode: PermissionMode): unknown {
    if (mode !== 'allow-all' || talk.mode === 'allow-all') return talk.setMode(mode)
    talk.show({
      id: 'allow-all',
      body: (cells) => wrap([{ text: `${t('mode.allow-all')}: `, style: { tone: 'bad', bold: true } }, { text: 'the agent runs every command and changes every file that you can, without asking. Use it only in a container or on a machine that can be lost.' }], cells),
      options: [{ label: 'No, keep asking', means: 'no', run: () => talk.show(null) }, { label: 'Yes, run everything', run: () => { talk.show(null); return talk.setMode(mode) } }],
      cancel: () => talk.show(null),
    })
    return undefined
  }
}

function pickThinking(talk: Talk, args: string): unknown {
  const wanted = args.toLowerCase()
  const named = THINKING_LEVELS.find((level) => level.id === wanted || t(level.nameKey).toLowerCase() === wanted)
  if (named) return talk.setThinking(named.id)
  if (args) throw new Error(`There is no level "${args}". There are: ${THINKING_LEVELS.map((level) => level.id).join(', ')}.`)
  return talk.show({
    id: 'thinking',
    body: () => [[{ text: 'How long may the model think?', style: BOLD }]],
    options: THINKING_LEVELS.map((level) => ({ label: t(level.nameKey), detail: t(level.descriptionKey), ...(level.id === talk.thinking ? { isCurrent: true } : {}), run: () => { talk.show(null); return talk.setThinking(level.id as ThinkingLevel) } })),
    cancel: () => talk.show(null),
  })
}

function pickModel(talk: Talk, args: string): unknown {
  const choices = choicesOf(talk.connections)
  if (!choices.length) return talk.askForKey()
  const use = (choice: ModelChoice) => talk.setModel(choice.model, choice.connection)
  const { found, near } = args ? findModel(choices, args) : { found: null, near: [] }
  if (found) return use(found)
  if (args && !near.length) throw new Error(`No model here is called "${args}". /model shows them all.`)
  const several = usable(talk.connections).length > 1
  return talk.show({
    id: 'model',
    isSearched: true,
    body: () => [[{ text: 'Which model?', style: BOLD }, { text: args ? `  ${near.length} fit "${clean(args)}"` : '', style: QUIET }]],
    options: [
      ...(near.length ? near : choices).map((choice): Option => ({
        label: choice.name,
        detail: [several ? choice.connectionName : '', choice.name === choice.model ? '' : choice.model].filter(Boolean).join(' · '),
        ...(choice.model === talk.model && choice.connection === talk.connection?.slug ? { isCurrent: true } : {}),
        run: () => { talk.show(null); return use(choice) },
      })),
      { label: 'Add the key of another provider', run: () => talk.askForKey() },
    ],
    cancel: () => talk.show(null),
  })
}

async function pickChat(talk: Talk, args: string): Promise<void> {
  const options = chatOptions(await talk.api.getSessions(), { folder: talk.options.folder, now: Date.now(), current: talk.chat?.id })
  const fitting = args ? options.filter((one) => `${one.id} ${one.label}`.toLowerCase().includes(args.toLowerCase())) : options
  if (!fitting.length) throw new Error(args ? `No chat here is called "${args}".` : 'There is no chat yet.')
  const open = async (id: string) => {
    talk.show(null)
    if (!(await talk.open(id))) throw new Error('This chat is gone.')
  }
  if (args && fitting.length === 1) return open(fitting[0]!.id)
  talk.show({
    id: 'chats',
    isSearched: true,
    body: () => [[{ text: 'Go on with which chat?', style: BOLD }]],
    options: fitting.map(({ id, label, detail, isCurrent }) => ({ label, detail, ...(isCurrent ? { isCurrent } : {}), run: () => open(id) })),
    cancel: () => talk.show(null),
  })
}

function limit(talk: Talk, args: string): unknown {
  if (/^(off|none|no|0)$/i.test(args)) return talk.setCostLimit(null).then(() => talk.say('This chat has no limit of its own.'))
  if (args) {
    const usd = Number(args.replace(/^\$|\s*(usd|dollars?)$/gi, '').replace(',', '.'))
    if (!Number.isFinite(usd) || usd <= 0) throw new Error('Write the limit as an amount in US dollars, such as /limit 2, or /limit off.')
    return talk.setCostLimit(usd).then(() => talk.say(`The agent stops in this chat when it has cost ${dollars(usd)} US dollars.`))
  }
  const { usd, limit: most } = talk.cost
  return talk.say(`This chat has cost ${dollars(usd)} US dollars. ${most === null ? 'It has no limit of its own; /limit 2 sets one.' : `It stops at ${dollars(most)}; /limit off takes the limit away.`}`)
}

async function rewind(talk: Talk): Promise<void> {
  const { chat } = talk
  if (!chat || chat.isWorking) throw new Error(chat ? 'Stop the turn first (Escape).' : 'There is nothing to go back to.')
  const checkpoints = await chat.command({ type: 'listCheckpoints' }) as SessionCheckpoint[]
  if (!checkpoints.length) throw new Error('There is nothing to go back to.')
  const texts = new Map(chat.session.messages.map((message) => [message.id, clean(message.content).split('\n')[0]!]))
  talk.show({
    id: 'rewind',
    body: (cells) => wrap([{ text: 'Go back to before which message?', style: BOLD }, { text: ' The files that the agent changed since then come back too.', style: QUIET }], cells),
    options: checkpoints.toReversed().map((one) => ({
      label: texts.get(one.messageId) ?? 'A message',
      detail: one.files.length ? `${one.files.length} ${one.files.length === 1 ? 'file' : 'files'}: ${one.files.slice(0, 3).map((file) => clean(file.displayPath)).join(', ')}${one.files.length > 3 ? ', …' : ''}` : 'no files',
      run: async () => {
        talk.show(null)
        await chat.command({ type: 'restoreCheckpoint', messageId: one.messageId })
        await chat.load()
      },
    })),
    cancel: () => talk.show(null),
  })
}

async function sources(talk: Talk): Promise<void> {
  const all = await talk.api.getSources(talk.workspaceId)
  const on = new Set(talk.chat?.session.enabledSourceSlugs ?? talk.settings?.enabledSourceSlugs ?? [])
  if (!all.length) return talk.say('No source is connected yet. nexgile mcp add connects one, and so does the desktop app.')
  const words: Record<string, string> = { connected: 'connected', needs_auth: 'needs a sign-in', failed: 'does not answer', untested: 'not tried yet', local_disabled: 'off' }
  talk.show({
    id: 'sources',
    body: () => [[{ text: 'Which sources may this chat use?', style: BOLD }]],
    options: all.map(({ config }) => ({ label: clean(config.name), detail: [config.type, words[config.connectionStatus ?? 'untested'] ?? ''].filter(Boolean).join(' · '), run: () => {} })),
    several: {
      ticked: all.flatMap(({ config }, i) => (on.has(config.slug) ? [i] : [])),
      done: async (ticked) => {
        talk.show(null)
        const chat = await talk.ensureChat()
        await chat.command({ type: 'setSources', sourceSlugs: ticked.map((i) => all[i]!.config.slug) })
      },
    },
    cancel: () => talk.show(null),
  })
}

const KEYS: Array<[string, string]> = [
  ['Enter', 'send'], ['Shift+Enter, Alt+Enter, Ctrl+J', 'a new line'], ['Esc', 'stop the agent, or go back'], ['Shift+Tab', 'the next mode'], ['Ctrl+R', 'show or fold the steps'],
  ['Up, Down', 'what you wrote before'], ['Page Up, Page Down, wheel', 'look through the chat'], ['Ctrl+C', 'empty the box, then stop, then leave'], ['Ctrl+D', 'leave'], ['Ctrl+L', 'draw the screen again'],
]

function help(talk: Talk): void {
  const names = OWN_COMMANDS.map((one): [string, string] => [`/${one.name}${one.hint ? ` ${one.hint}` : ''}`, one.description])
  talk.card((cells) => {
    const rows = (title: string, list: Array<[string, string]>): Line[] => {
      const left = Math.min(32, Math.max(...list.map(([name]) => name.length)) + 2)
      return [[{ text: title, style: BOLD }], ...list.flatMap(([name, words]) => wrap([{ text: words }], cells, [{ text: `  ${name.padEnd(left)}`, style: { tone: 'accent' } }], [{ text: ' '.repeat(left + 2) }]))]
    }
    return [...rows('Commands', names), [], ...wrap([{ text: 'Type / to see all of them, with your skills and the commands of this folder. Type @ for a file.', style: QUIET }], cells), [], ...rows('Keys', KEYS)]
  })
}

export const OWN_COMMANDS: readonly OwnCommand[] = [
  { name: 'help', description: 'Commands and keys', run: help },
  { name: 'model', hint: '[name]', description: 'Choose the model', run: pickModel },
  { name: 'mode', also: ['permissions'], hint: '[name]', description: 'Choose what the agent may do without asking', run: pickMode },
  { name: 'effort', also: ['thinking'], hint: '[level]', description: 'Choose how long the model may think', run: pickThinking },
  { name: 'new', also: ['clear'], description: 'Start a new chat; this one stays', run: (talk) => talk.startAnew() },
  { name: 'resume', also: ['continue', 'sessions'], hint: '[name]', description: 'Go on with another chat', run: pickChat },
  { name: 'rename', hint: '<name>', description: 'Give this chat a name', run: async (talk, args) => {
    if (!args) throw new Error('Write the name after it, such as /rename Voucher for the basket.')
    await (await talk.ensureChat()).command({ type: 'rename', name: args })
    talk.say(`This chat is called "${clean(args)}" now.`)
  } },
  { name: 'limit', also: ['cost'], hint: '[amount | off]', description: 'What this chat has cost, and where it stops', run: limit },
  { name: 'rewind', also: ['undo'], description: 'Go back to before a message, with the files', run: rewind },
  { name: 'sources', also: ['mcp'], description: 'Choose the sources that this chat may use', run: sources },
  { name: 'trust', also: ['hooks'], description: 'The trust in this folder, and what of its hooks and sources runs', run: showTrust },
  { name: 'steps', description: 'Show or fold the steps (Ctrl+R)', run: (talk, _args, face) => { if (!face.toggleSteps()) talk.say('The steps are written out here as they come.') } },
  { name: 'copy', description: 'Copy the last answer', run: (talk, _args, face) => {
    const answer = talk.chat?.lastAnswer
    if (!answer) throw new Error('There is no answer yet.')
    talk.say(face.copy(answer) ? 'Copied, if your terminal allows it.' : 'There is no clipboard here.')
  } },
  { name: 'doctor', description: 'Look whether everything works on this computer', run: async (talk, _args, face) => {
    talk.say('Looking…')
    const lines = await face.doctor()
    talk.notice = null
    talk.card(() => lines)
  } },
  { name: 'quit', also: ['exit'], description: 'Leave; the chat stays', run: (_talk, _args, face) => face.quit() },
]

/** Commands that the engine carries out when they are sent as a message, beside skills, command files and those of plugins. */
const ENGINE_COMMANDS: MenuItem[] = [
  { name: 'compact', hint: '[what matters]', description: t('slash.compact.description') },
  ...PROMPT_SLASH_COMMANDS.map((one) => ({ name: one.id, description: t(`slash.prompt.${one.id}.description`), ...(one.argumentHint ? { hint: one.argumentHint } : {}) })),
  { name: 'context-gatherer', hint: '<question>', description: t('slash.subagent.context-gatherer.description') },
  { name: 'general-task-execution', hint: '<task>', description: t('slash.subagent.general-task-execution.description') },
]
const CARD_COMMANDS: MenuItem[] = EDITOR_SLASH_COMMANDS.map((one) => ({ name: one.id, description: t(`slash.editor.${one.id}.description`), ...(one.argumentHint ? { hint: one.argumentHint } : {}) }))

/** All of them, those of this folder last. What the engine cannot list now is left out, not a reason to show nothing. */
export async function menuOf(talk: Talk): Promise<MenuItem[]> {
  const known: MenuItem[] = [...OWN_COMMANDS.map(({ name, description, hint }) => ({ name, description, ...(hint ? { hint } : {}) })), ...ENGINE_COMMANDS, ...CARD_COMMANDS]
  if (talk.state !== 'ready') return known
  const [invocations, steering, prompts] = await Promise.all([
    talk.api.listSlashInvocations(talk.workspaceId, talk.folder).catch(() => []),
    talk.api.listSteering(talk.workspaceId, talk.folder).then((list) => list.files.filter((file) => !file.overridden && file.inclusion !== 'always'), () => []),
    talk.chat ? talk.chat.command({ type: 'editorCommand', request: { kind: 'mcpPrompts' } }).then((groups) => groups as McpPromptGroup[], () => []) : [],
  ])
  const names = new Set(known.map((one) => one.name.toLowerCase()))
  const theirs: MenuItem[] = [
    ...invocations.filter((one) => !one.commandFile?.unused).map((one) => ({ name: one.name, description: one.description ?? one.label, ...(one.argumentHint ? { hint: one.argumentHint } : {}) })),
    ...steering.map((file) => ({ name: file.name, description: file.description ?? 'Instructions of this folder' })),
    ...prompts.flatMap((group) => group.prompts.map((prompt) => ({ name: `mcp__${group.sourceSlug}__${prompt.name}`, description: prompt.description ?? prompt.title ?? group.sourceName }))),
  ]
  for (const one of theirs) {
    if (names.has(one.name.toLowerCase())) continue
    names.add(one.name.toLowerCase())
    known.push({ ...one, name: clean(one.name), description: clean(one.description).split('\n')[0]! })
  }
  return known
}

/** What a text before the cursor looks for: a command at the beginning of the message. */
export function commandLookedFor(text: string): string | null {
  return /^\/([\w:.-]*)$/.exec(text)?.[1]?.toLowerCase() ?? null
}

/** Those that begin with it first, then those that hold it in the name, then in the description. */
export function fitting(menu: MenuItem[], looked: string): MenuItem[] {
  if (!looked) return menu
  const rank = (one: MenuItem) => {
    const name = one.name.toLowerCase()
    return name.startsWith(looked) ? 0 : name.includes(looked) ? 1 : one.description.toLowerCase().includes(looked) ? 2 : 3
  }
  return menu.map((one) => ({ one, rank: rank(one) })).filter(({ rank: value }) => value < 3).toSorted((a, b) => a.rank - b.rank).map(({ one }) => one)
}

export type Outcome = 'done' | 'unknown'

/** Sends a line of the message box where it belongs. `unknown`: it looks like a command and is none; the person gets it back. */
export async function submit(talk: Talk, text: string, face: Face, files?: SentFiles): Promise<Outcome> {
  const typed = /^\/([\w:.-]+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (typed) {
    const name = typed[1]!.toLowerCase()
    const args = (typed[2] ?? '').trim()
    const own = OWN_COMMANDS.find((one) => one.name === name || one.also?.includes(name))
    if (own) {
      talk.notice = null
      await talk.run(() => own.run(talk, args, face))
      return 'done'
    }
    const card = parseEditorCommand(text)
    if (card) {
      talk.notice = null
      await talk.run(() => runAppCommand(talk, card))
      return 'done'
    }
    const menu = await menuOf(talk)
    if (!menu.some((one) => one.name.toLowerCase() === name)) {
      const near = fitting(menu, name)[0] ?? menu.find((one) => one.name.startsWith(name.slice(0, 2)))
      talk.say(`There is no command /${name}.${near ? ` Did you mean /${near.name}?` : ''}`, 'warn')
      return 'unknown'
    }
  }
  await talk.run(() => talk.send(text, files))
  return 'done'
}
