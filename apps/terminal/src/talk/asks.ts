/** What waits for the person in a chat (an approval, a question, a plan, a form), as a dialog. The choices and their words are the app's. */
import { resolve } from 'node:path'
import type { PermissionRequest } from '@nexgile/core/types'
import type { McpElicitationRequest, UserQuestionRequest } from '@nexgile/shared/protocol'
import { approvalReason, valuesBeside } from '@nexgile/shared/threads/approvals'
import { permissionToolName } from '@nexgile/ui/chat/tool-display'
import type { Ask, Chat } from '../chat/chat'
import { shownPath } from '../screen/conversation'
import { askedChange } from '../screen/diff'
import { markdown } from '../screen/markdown'
import { readSmall } from '../screen/read-small'
import { cleanVisibly, hardWrap, wrap, type Line, type Piece } from '../screen/text'
import { t } from '../words'
import type { Dialog, Option, Reply } from './dialog'

const WARN = { tone: 'warn', bold: true } as const
const QUIET = { tone: 'quiet' } as const
/** More than any change that a person would still read; the lines can be looked through */
const CHANGE_LINES = 2_000

export interface AskPlace {
  chat: Chat
  /** What is written next answers this question */
  reply(reply: Reply | null): void
  openPage(url: string): Promise<void>
  problem(error: unknown): void
  /** Signs in at a source, in the browser; ends when the person did, or could not. */
  signIn(sourceSlug: string, requestId: string): Promise<void>
  /** The code that the page showed, for a browser on another computer. */
  signInCode(sourceSlug: string, code: string): Promise<boolean>
}

export function dialogOf(ask: Ask, place: AskPlace): Dialog {
  switch (ask.kind) {
    case 'permission': return permission(ask.request, place)
    case 'question': return question(ask.request, place)
    case 'form': return form(ask.request, place)
    case 'plan': return plan(ask, place)
    case 'hook': return hook(ask, place)
    case 'sign-in': return signIn(ask, place)
  }
}

const RISKS: Record<string, string> = { deletes: 'chat.permissionRisk.deletes', sends: 'chat.permissionRisk.sends', publishes: 'chat.permissionRisk.publishes', credentials: 'chat.permissionRisk.credentials', system: 'chat.permissionRisk.system', spends: 'chat.permissionRisk.spends' }

export function ruleText(rule: NonNullable<PermissionRequest['allowRule']>): string {
  return rule.capability === 'web' ? `domain:${rule.match}` : rule.source ? `${rule.source} · ${rule.match}` : rule.match
}

const indent = (lines: Line[]): Line[] => lines.map((line) => [{ text: '  ' }, ...line])

/** Everything that would run, with signs that nobody could see written out. Nothing is left out: who approves must be able to read all of it. */
function shownCommand(command: string, cells: number): Line[] {
  return indent(cleanVisibly(command).split('\n').flatMap((line) => hardWrap(line, cells - 2, { bold: true })))
}

const PLACES = ['message', 'attachment', 'file', 'command', 'source']

/** A rule of the organisation asks before something goes to a model. What it is about stands here only as far as the engine says it. */
function messageRule({ requestId: id, messageRules }: PermissionRequest, chat: Chat): Dialog {
  const { names = [], place = '', about } = messageRules ?? {}
  return {
    id,
    isFromWork: true,
    body: (cells) => [
      ...wrap([{ text: t('chat.hidden.ask.title', { count: names.length, names: names.map((name) => `"${cleanVisibly(name)}"`).join(', ') }), style: WARN }], cells),
      ...wrap([{ text: t(`chat.hidden.ask.place.${PLACES.includes(place) ? place : 'other'}`) }], cells),
      ...(about ? shownCommand(about, cells) : []),
      ...wrap([{ text: t('chat.hidden.ask.foot'), style: QUIET }], cells),
    ],
    options: [{ label: t('chat.hidden.ask.send'), run: () => chat.allow(id, true) }, { label: t('chat.hidden.ask.hide'), means: 'no', run: () => chat.allow(id, false) }],
    refuse: () => chat.allow(id, false),
    cancel: () => chat.stop(),
  }
}

/** A chat that waits after each step that changed files, until a person looked at it. */
function review({ requestId: id, reviewFiles = [] }: PermissionRequest, chat: Chat): Dialog {
  return {
    id,
    isFromWork: true,
    body: (cells) => [
      ...wrap([{ text: t('supervised.reviewTitle'), style: WARN }, { text: `  ${t('supervised.reviewBody', { count: reviewFiles.length })}` }], cells),
      ...reviewFiles.flatMap((file) => wrap([{ text: cleanVisibly(file) }], cells, [{ text: '  ' }], [{ text: '    ' }])),
    ],
    options: [{ label: t('supervised.continue'), run: () => chat.allow(id, true) }, { label: t('supervised.stop'), means: 'no', run: () => chat.stop() }],
    cancel: () => chat.stop(),
  }
}

/** What a person must know to answer, for whoever shows it. */
export interface PermissionFacts {
  /** The question itself, without the command or the file that it is about */
  title: string
  /** A change: the file as the person in the folder writes it */
  file: string | null
  command: string | null
  reason: string | null
  risks: string[]
  notes: string[]
}

export function permissionFacts(request: PermissionRequest, folder: string): PermissionFacts {
  const { change } = request
  const file = change && request.command ? shownPath(request.command, folder) : null
  const command = !file && request.command && request.command !== request.toolName ? request.command : null
  const why = request.alwaysAsk === 'rules' ? t('chat.alwaysAskRulesTip') : request.alwaysAsk === 'own_rights' ? t('chat.alwaysAskOwnRightsTip') : request.alwaysAsk ? t('chat.alwaysAskTip') : null
  return {
    title: request.type === 'computer_use' ? (request.appName ? t('chat.computerUsePermissionTitle', { app: request.appName }) : t('chat.computerUseScreenTitle'))
      : change ? 'Allow this change?' : command && request.type !== 'api_mutation' ? 'Allow this command?' : `Allow ${permissionToolName(request.toolName)}?`,
    file,
    command,
    reason: approvalReason(request.description, request.toolName, request.command) || null,
    risks: (request.risks ?? []).flatMap((risk) => (RISKS[risk] ? [t(RISKS[risk])] : [])),
    notes: [request.reason, request.impact, why].filter((text): text is string => !!text),
  }
}

function permission(request: PermissionRequest, { chat, reply }: AskPlace): Dialog {
  if (request.type === 'message_rule') return messageRule(request, chat)
  if (request.type === 'supervised_review') return review(request, chat)
  const { requestId: id, change } = request
  const isComputerUse = request.type === 'computer_use'
  const canRemember = request.canRemember !== false && !request.alwaysAsk
  const folder = chat.session.workingDirectory ?? '/'
  const { title: words, file, command, reason, risks, notes } = permissionFacts(request, folder)
  const answer = (isAllowed: boolean, isAlways = false, mode?: 'accept-edits' | 'guarded') => chat.allow(id, isAllowed, isAlways, mode ? { switchToMode: mode } : undefined)
  const options: Option[] = [{ label: isComputerUse ? t('chat.permissionAllow') : t('chat.permissionYes'), run: () => answer(true) }]
  if (canRemember) {
    options.push({
      label: isComputerUse ? t('chat.permissionAlwaysAllow') : request.allowRule ? `Yes, and do not ask again for ${cleanVisibly(ruleText(request.allowRule))}` : t('chat.permissionYesDontAskAgainSession'),
      means: 'always',
      run: () => answer(true, true),
    })
  }
  if (request.offerAcceptEdits) options.push({ label: t('chat.permissionYesAllowAllEdits'), means: 'always', run: () => answer(true, false, 'accept-edits') })
  if (request.offerAutoMode) options.push({ label: t('chat.permissionYesSwitchToAuto'), means: 'always', run: () => answer(true, false, 'guarded') })
  options.push({
    label: 'No, and say what to do instead',
    plain: 'No',
    means: 'no',
    run: () => reply({
      prompt: 'Say what to do instead, or press Enter for a plain no',
      isOptional: true,
      cancelWords: 'back to the question',
      send: async (text) => {
        await answer(false)
        if (text.trim()) await chat.send(text)
      },
      cancel: () => reply(null),
    }),
  })
  return {
    id,
    isFromWork: true,
    options,
    body: (cells) => {
      const short = command && !command.includes('\n') && command.length < cells - 28 ? cleanVisibly(command) : null
      const named = isComputerUse ? null : file ? cleanVisibly(file) : short
      const title: Piece[] = [{ text: words, style: WARN }, ...(named ? [{ text: '  ' }, { text: named, style: { bold: true as const } }] : [])]
      const lines = wrap(title, cells)
      if (reason) lines.push(...indent(wrap([{ text: cleanVisibly(reason), style: QUIET }], cells - 2)))
      if (command && !short) lines.push(...shownCommand(command, cells))
      for (const argument of valuesBeside(request.type, request.command, request.arguments)) {
        lines.push(...wrap([{ text: cleanVisibly(argument.value) || t('chat.permissionArgumentEmpty') }, ...(argument.more ? [{ text: ` ${t('chat.permissionArgumentMore', { count: argument.more })}`, style: QUIET }] : [])], cells, [{ text: `  ${cleanVisibly(argument.name)}: `, style: QUIET }], [{ text: '    ' }]))
      }
      for (const text of request.skillCommands ?? []) lines.push(...shownCommand(text, cells))
      if (change) lines.push(...indent(askedChange(change, cells - 2, CHANGE_LINES, change.replaces || !request.command ? null : readSmall(resolve(folder, request.command)))))
      if (risks.length) lines.push([{ text: `  ${risks.join(' · ')}`, style: { tone: 'bad' } }])
      for (const text of notes) lines.push(...indent(wrap([{ text: cleanVisibly(text), style: QUIET }], cells - 2)))
      return lines
    },
    refuse: () => answer(false),
    // Escape stops the turn, as everywhere; the answer to this is then no
    cancel: () => chat.stop(),
  }
}

/** Answers to the first questions of a set, until the last one is answered. */
const partly = new Map<string, string[][]>()

function question(request: UserQuestionRequest, { chat, reply }: AskPlace): Dialog {
  const id = request.requestId
  const own = (prompt: string, send: (text: string) => unknown): Option => ({
    label: 'Something else',
    detail: 'write it',
    takesWords: true,
    run: () => reply({ prompt, cancelWords: 'back to the question', send, cancel: () => reply(null) }),
  })
  if (request.kind === 'followup') {
    return {
      id,
      isFromWork: true,
      body: (cells) => markdown(request.question, cells),
      options: [
        ...request.suggestions.map((one) => ({ label: cleanVisibly(one.answer), ...(one.modeName ? { detail: one.modeName } : {}), run: () => chat.answer(id, { action: 'answer', text: one.answer, ...(one.mode ? { mode: one.mode } : {}) }) })),
        own('Write your answer', (text) => chat.answer(id, { action: 'answer', text })),
      ],
      cancel: () => chat.stop(),
    }
  }
  const before = partly.get(id) ?? []
  const at = Math.min(before.length, request.questions.length - 1)
  const asked = request.questions[at]!
  const take = (picked: string[]) => {
    const answers = [...before, picked]
    if (answers.length < request.questions.length) {
      partly.set(id, answers)
      reply(null)
      return
    }
    partly.delete(id)
    return chat.answer(id, { action: 'answer', answers })
  }
  return {
    id: `${id}:${at}`,
    isFromWork: true,
    body: (cells) => [
      ...(request.questions.length > 1 ? [[{ text: `${asked.header ? `${cleanVisibly(asked.header)} · ` : ''}Question ${at + 1} of ${request.questions.length}`, style: QUIET }]] : []),
      ...markdown(asked.question, cells),
    ],
    options: [
      ...asked.options.map((option) => ({ label: cleanVisibly(option.label), ...(option.description ? { detail: cleanVisibly(option.description) } : {}), run: () => take([option.label]) })),
      own('Write your answer', (text) => take([text])),
    ],
    ...(asked.multiple ? { several: { ticked: asked.options.flatMap((option, i) => (option.label === asked.default ? [i] : [])), done: (ticked: number[]) => take(ticked.map((i) => asked.options[i]!.label)) } } : {}),
    cancel: () => { partly.delete(id); return chat.answer(id, { action: 'dismiss' }) },
  }
}

interface Field {
  name: string
  title: string
  description?: string
  type: string
  choices?: Array<{ value: string; label: string }>
  isRequired: boolean
  standard?: unknown
}

function fieldsOf(schema: Record<string, unknown> | undefined): Field[] {
  const properties = (schema?.properties ?? {}) as Record<string, Record<string, unknown>>
  const required = Array.isArray(schema?.required) ? schema.required as string[] : []
  return Object.entries(properties).map(([name, property]) => {
    const names = property.enumNames as string[] | undefined
    const choices = Array.isArray(property.enum) ? (property.enum as string[]).map((value, i) => ({ value, label: names?.[i] ?? value }))
      : Array.isArray(property.oneOf) ? (property.oneOf as Array<{ const: string; title?: string }>).map((one) => ({ value: one.const, label: one.title ?? one.const })) : undefined
    return { name, title: String(property.title ?? name), ...(property.description ? { description: String(property.description) } : {}), type: String(property.type ?? 'string'), ...(choices ? { choices } : {}), isRequired: required.includes(name), standard: property.default }
  })
}

const filled = new Map<string, Record<string, unknown>>()

/** A source asks for something: one field after the other, or a page to open. */
function form(request: McpElicitationRequest, { chat, reply, openPage, problem }: AskPlace): Dialog {
  const id = request.requestId
  const says: (cells: number) => Line[] = (cells) => [...wrap([{ text: `${cleanVisibly(request.serverName)} asks: `, style: WARN }, { text: cleanVisibly(request.message) }], cells)]
  const end = (action: 'accept' | 'decline' | 'cancel', content?: Record<string, unknown>) => { filled.delete(id); return chat.answerForm(id, action, content) }
  const decline: Option = { label: 'Decline', means: 'no', run: () => end('decline') }
  if (request.mode === 'url') {
    return {
      id,
      isFromWork: true,
      body: (cells) => [...says(cells), ...indent(hardWrap(cleanVisibly(request.url ?? ''), cells - 2, { underline: true }))],
      options: [{ label: 'Open this page', run: () => openPage(request.url ?? '').then(() => end('accept'), problem) }, decline],
      cancel: () => end('cancel'),
    }
  }
  const values = filled.get(id) ?? {}
  const fields = fieldsOf(request.requestedSchema)
  const field = fields.find((one) => !(one.name in values))
  const next = (value: unknown) => {
    const all = { ...values, [field!.name]: value }
    filled.set(id, all)
    reply(null)
  }
  if (!field) {
    const given = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))
    return {
      id: `${id}:send`,
      isFromWork: true,
      body: (cells) => [...says(cells), ...fields.flatMap((one) => (given[one.name] === undefined ? [] : wrap([{ text: String(given[one.name]) }], cells, [{ text: `  ${cleanVisibly(one.title)}: `, style: QUIET }], [{ text: '    ' }])))],
      options: [{ label: 'Send', run: () => end('accept', given) }, ...(fields.length ? [{ label: 'Fill in again', run: () => { filled.delete(id); reply(null) } }] : []), decline],
      cancel: () => end('cancel'),
    }
  }
  const left = fields.length > 1 ? `Field ${fields.indexOf(field) + 1} of ${fields.length} · ` : ''
  const body = (cells: number): Line[] => [...says(cells), ...wrap([{ text: left, style: QUIET }, { text: cleanVisibly(field.title), style: { bold: true } }, { text: field.isRequired ? '' : '  not required', style: QUIET }], cells), ...(field.description ? wrap([{ text: cleanVisibly(field.description), style: QUIET }], cells) : [])]
  const skip: Option[] = field.isRequired ? [] : [{ label: 'Leave it out', run: () => next(undefined) }]
  const standard = (value: unknown) => (value === field.standard ? { isCurrent: true } : {})
  if (field.type === 'boolean') return { id: `${id}:${field.name}`, isFromWork: true, body, options: [{ label: 'Yes', ...standard(true), run: () => next(true) }, { label: 'No', ...standard(false), run: () => next(false) }, ...skip, decline], cancel: () => end('cancel') }
  if (field.choices) return { id: `${id}:${field.name}`, isFromWork: true, body, options: [...field.choices.map((one) => ({ label: cleanVisibly(one.label), ...standard(one.value), run: () => next(one.value) })), ...skip, decline], cancel: () => end('cancel') }
  const isNumber = field.type === 'number' || field.type === 'integer'
  const write: Option = {
    label: 'Write it',
    takesWords: true,
    run: () => reply({
      prompt: field.title,
      cancelWords: 'back to the question',
      send: (text) => {
        const value = isNumber ? Number(text.trim()) : text
        if (isNumber && (text.trim() === '' || !Number.isFinite(value) || (field.type === 'integer' && !Number.isInteger(value)))) throw new Error(field.type === 'integer' ? 'That is no whole number.' : 'That is no number.')
        next(value)
      },
      cancel: () => reply(null),
    }),
  }
  const known: Option[] = field.standard === undefined ? [] : [{ label: String(field.standard), run: () => next(field.standard) }]
  return { id: `${id}:${field.name}`, isFromWork: true, body, options: [...known, write, ...skip, decline], cancel: () => end('cancel') }
}

/** A plan waits: go on, in which way, or say what is missing. */
function plan(ask: Extract<Ask, { kind: 'plan' }>, { chat, reply, problem }: AskPlace): Dialog {
  const { id } = ask
  const go = async (mode: 'guarded' | 'accept-edits' | 'ask') => {
    if (ask.isPlanExit) await chat.command({ type: 'planExitChoice', messageId: id, choice: 'implement' })
    else {
      if (chat.session.permissionMode === 'safe') await chat.command({ type: 'setPermissionMode', mode })
      await chat.send(t('plan.approved'))
    }
  }
  const words: Option = {
    label: 'No, and say what to change in the plan',
    means: 'no',
    run: () => reply({
      prompt: 'What should change in the plan?',
      cancelWords: 'back to the plan',
      send: async (text) => {
        if (ask.isPlanExit) await chat.command({ type: 'planExitChoice', messageId: id, choice: 'refine', review: { feedback: text } })
        else await chat.send(text)
      },
      cancel: () => reply(null),
    }),
  }
  return {
    id,
    isFromWork: true,
    body: () => [[{ text: 'Go on with this plan?', style: WARN }]],
    options: ask.isPlanExit
      ? [{ label: 'Yes, go on', run: () => go('guarded') }, { label: 'Yes, in a new chat with only the plan', opensChat: true, run: () => chat.command({ type: 'planExitChoice', messageId: id, choice: 'fresh' }).catch(problem) }, words]
      : [{ label: 'Yes, and use Auto', run: () => go('guarded') }, { label: 'Yes, and ask me before each change', run: () => go('ask') }, words],
    cancel: () => chat.leavePlan(id),
  }
}

function hook({ id, message }: Extract<Ask, { kind: 'hook' }>, { chat }: AskPlace): Dialog {
  const confirm = message.hookConfirm!
  const answer = (value: string | null) => chat.command({ type: 'respondHookConfirm', messageId: id, value })
  return {
    id,
    isFromWork: true,
    body: (cells) => [
      ...wrap([{ text: `The hook ${cleanVisibly(confirm.hookName)} asks: `, style: WARN }, { text: cleanVisibly(confirm.message) }], cells),
    ],
    options: [...confirm.options.map((option) => ({ label: cleanVisibly(option.label), run: () => answer(option.value) })), { label: 'Skip this hook', means: 'no', run: () => answer(null) }],
    cancel: () => answer(null),
  }
}

/** What the person typed so far for a source that wants more than one value. */
const typed = new Map<string, Record<string, string>>()

/** A source needs a sign-in: in the browser, or with a key that is typed here and goes straight into the store for keys. */
function signIn({ id, message }: Extract<Ask, { kind: 'sign-in' }>, { chat, reply, signIn: open, signInCode, problem }: AskPlace): Dialog {
  const name = cleanVisibly(message.authSourceName ?? message.authSourceSlug ?? 'A source')
  const slug = message.authSourceSlug ?? ''
  const cancel = () => { typed.delete(id); return chat.answerSignIn(id, { type: 'credential', cancelled: true }) }
  const without: Option = { label: 'Go on without it', means: 'no', run: cancel }
  const body = (cells: number): Line[] => [
    ...wrap([{ text: message.authRequestType === 'credential' ? `${name} needs a key.` : `${name} needs a sign-in.`, style: WARN }, { text: message.authDescription ? ` ${cleanVisibly(message.authDescription)}` : '' }], cells),
    ...(message.authHint ? wrap([{ text: cleanVisibly(message.authHint), style: QUIET }], cells) : []),
    ...(message.authError ? wrap([{ text: cleanVisibly(message.authError), style: { tone: 'bad' } }], cells) : []),
  ]
  if (message.authRequestType !== 'credential') {
    const paste: Option = {
      label: 'Paste the code that the page shows',
      detail: 'when the browser is on another computer',
      needsSecret: true,
      run: () => reply({
        prompt: 'The code, or the whole address that the browser ended at',
        isSecret: true,
        cancelWords: 'back',
        send: async (text) => { if (!(await signInCode(slug, text))) throw new Error('No sign-in waits for this code. Open the page first.') },
        cancel: () => reply(null),
      }),
    }
    return { id, isFromWork: true, body, options: [{ label: 'Open the page to sign in', run: () => open(slug, id).catch(problem) }, paste, without], cancel }
  }
  const mode = message.authCredentialMode
  const fields = mode === 'basic' ? [{ key: 'username', label: message.authLabels?.username ?? 'Username', isSecret: false }, { key: 'password', label: message.authLabels?.password ?? 'Password', isSecret: true }]
    : mode === 'multi-header' && message.authHeaderNames?.length ? message.authHeaderNames.map((header) => ({ key: header, label: header, isSecret: true }))
      : [{ key: 'value', label: message.authLabels?.credential ?? (mode === 'bearer' ? 'Token' : 'API key'), isSecret: true }]
  const values = typed.get(id) ?? {}
  const field = fields.find((one) => !(one.key in values)) ?? fields.at(-1)!
  const isOptional = field.key === 'password' && message.authPasswordRequired === false
  const enter: Option = {
    label: `Type the ${field.label}`,
    detail: 'it goes into the store for keys, not to the agent',
    ...(fields.some((one) => one.isSecret) ? { needsSecret: true as const } : {}),
    run: () => reply({
      prompt: field.label,
      ...(field.isSecret ? { isSecret: true } : {}),
      ...(isOptional ? { isOptional: true } : {}),
      cancelWords: 'back',
      send: async (text) => {
        const all = { ...values, [field.key]: text.trim() }
        if (fields.some((one) => !(one.key in all))) {
          typed.set(id, all)
          reply(null)
          return
        }
        typed.delete(id)
        await chat.answerSignIn(id, { type: 'credential', cancelled: false, ...(mode === 'basic' ? { username: all.username, password: all.password } : mode === 'multi-header' ? { headers: all } : { value: all.value }) })
      },
      cancel: () => reply(null),
    }),
  }
  return { id: `${id}:${field.key}`, isFromWork: true, body, options: [enter, without], cancel }
}
