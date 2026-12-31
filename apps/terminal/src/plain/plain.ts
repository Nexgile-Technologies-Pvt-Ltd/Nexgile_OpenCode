/**
 * The chat as lines that come one after the other: for a screen reader, for a terminal that cannot place its cursor, and for a log. Nothing
 * is drawn over, nothing is said by a colour or a sign alone, and each thing is said once.
 */
import type { Turn } from '@nexgile/ui/chat/turn-utils'
import { describeStep, filePathOf, stepKind } from '@nexgile/ui/chat/work-log-summary'
import type { Args } from '../args'
import { examine } from '../commands/doctor'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import { changeBlock, turnLines, type ConversationOptions } from '../screen/conversation'
import { markdown } from '../screen/markdown'
import { readSmall } from '../screen/read-small'
import { chatFor } from '../print/run'
import { goodbye, talkOf } from '../screen/run'
import { clean, plain, type Line } from '../screen/text'
import { submit, type Face } from '../talk/commands'
import type { Dialog } from '../talk/dialog'
import { withMentions } from '../talk/files'
import { dollars } from '../talk/money'
import type { Talk } from '../talk/talk'
import { ASKING } from '../engine/key-store/asking'
import { Prompter } from './prompt'

/** The terminal breaks the lines itself: a screen reader then reads a sentence as one. */
const CELLS = 1_000
const SETTLES_MS = 400
const LEAVES_WITHIN_MS = 2_000
/** Turns that are read out when an older chat is opened */
const EARLIER = 4

/** What of a chat is new since the last look, as lines. */
export class Reading {
  private seen = new Set<string>()
  private chatId: string | null = null

  constructor(private readonly folder: () => string) {}

  private once(id: string, lines: () => string[]): string[] {
    if (this.seen.has(id)) return []
    this.seen.add(id)
    return lines()
  }

  next(chatId: string | null, turns: Turn[], isTypedHere: (id: string) => boolean): string[] {
    const options: ConversationOptions = { cells: CELLS, isUnfolded: false, folder: this.folder(), readFile: readSmall }
    if (chatId === null) { this.chatId = null; return [] }
    if (this.chatId !== chatId) {
      this.chatId = chatId
      this.seen = new Set()
      const older = Math.max(0, turns.length - EARLIER)
      for (const turn of turns.slice(0, older)) this.read(turn, options, () => false)
      return [...(older ? [`${older} earlier parts of this chat are not read out.`] : []), ...turns.slice(older).flatMap((turn) => this.read(turn, options, isTypedHere))]
    }
    return turns.flatMap((turn) => this.read(turn, options, isTypedHere))
  }

  private read(turn: Turn, options: ConversationOptions, isTypedHere: (id: string) => boolean): string[] {
    const said = (lines: Line[]) => lines.map(plain)
    if (turn.type !== 'assistant') {
      const { message } = turn
      if (turn.type === 'user' && isTypedHere(message.sentAs ?? message.id)) return this.once(message.id, () => [])
      return this.once(`${message.id}:${message.authStatus ?? ''}`, () => said(turnLines(turn, options)))
    }
    const out: string[] = []
    for (const step of turn.activities) {
      if (step.type === 'tool') {
        const kind = stepKind(step.toolName)
        const isChange = (kind === 'edit' || kind === 'write') && !!filePathOf(step)
        // What a helper of the agent does is part of its step
        if (step.parentId) continue
        if (!isChange) out.push(...this.once(step.id, () => [`Step: ${clean(describeStep(step).text)}`]))
        if (step.status === 'error') out.push(...this.once(`${step.id}:end`, () => [`Failed: ${clean(describeStep(step).text)}`, ...clean(step.error || step.content || '').trim().split('\n').slice(-12)]))
        else if (isChange && step.status === 'completed') out.push(...this.once(`${step.id}:end`, () => ['Changed:', ...said(changeBlock(step, options))]))
      } else if (step.type === 'intermediate' && step.status !== 'running' && step.content?.trim()) out.push(...this.once(step.id, () => said(markdown(step.content!, CELLS))))
      else if (step.type === 'plan' && step.content) out.push(...this.once(step.id, () => ['Plan:', ...said(markdown(step.content!, CELLS))]))
    }
    const { response } = turn
    if (response?.text && !response.isStreaming) out.push(...this.once(response.messageId ?? `${turn.turnId}:answer`, () => said(markdown(response.text, CELLS))))
    return out
  }
}

/** A question with its answers as numbers. */
export function dialogText(dialog: Dialog): string[] {
  return [
    ...dialog.body(CELLS).map(plain),
    ...dialog.options.map((option, i) => `  ${i + 1}. ${option.label}${option.isCurrent ? ' (in use)' : ''}${option.detail ? `: ${option.detail}` : ''}${dialog.several?.ticked.includes(i) ? ' (chosen now)' : ''}`),
    dialog.several ? 'Write the numbers that you want, with commas between them, 0 for none, or cancel.' : 'Write a number, or cancel.',
  ]
}

/** Carries out what was written to a question. False: it is no answer, and may be a message. */
export async function answer(dialog: Dialog, line: string, talk: Talk): Promise<boolean> {
  const text = line.trim().toLowerCase()
  if (text === 'cancel' || text === 'c') { await talk.run(() => dialog.cancel()); return true }
  if (dialog.several) {
    if (!/^\d+(\s*[, ]\s*\d+)*$/.test(text)) return false
    const numbers = text.split(/[, ]+/).map(Number).filter((one) => one > 0)
    if (numbers.some((one) => one > dialog.options.length)) return false
    const own = numbers.length === 1 && dialog.options[numbers[0]! - 1]?.label === 'Something else' ? dialog.options[numbers[0]! - 1] : undefined
    await talk.run(() => (own ? own.run() : dialog.several!.done(numbers.map((one) => one - 1).toSorted((a, b) => a - b))))
    return true
  }
  const option = /^\d+$/.test(text) ? dialog.options[Number(text) - 1] : undefined
  if (!option) return false
  await talk.run(() => option.run())
  return true
}

export async function runPlain(here: Here, args: Args, message: string): Promise<ExitCode> {
  const talk = talkOf(here, args)
  const prompter = new Prompter(undefined, talk.options.history.entries)
  const reading = new Reading(() => talk.folder)
  let code: ExitCode = EXIT.done
  let isOver = false
  let failure: unknown
  let pressedAt = 0
  let asked = null as { id: string; since: number } | null
  let head = ''
  let notice: Talk['notice'] = null
  let wasWorking = false
  let lost: string | null = null
  const cards = new Map<object, string>()
  const { promise: left, resolve: leave } = Promise.withResolvers<null>()
  const quit = (how: ExitCode = EXIT.done) => { code = how; isOver = true; leave(null) }
  const write = (lines: string[]) => { if (lines.length) prompter.write(lines.join('\n')) }

  const face: Face = {
    quit: () => quit(),
    toggleSteps: () => false,
    copy: () => false,
    doctor: () => examine(here).then((report) => report.lines(CELLS)),
  }
  const look = () => {
    if (isOver) return
    if (talk.state === 'ready' && talk.head !== head) { head = talk.head; write([head]) }
    if (talk.lostWords !== lost) {
      if (talk.lostWords !== null) write([clean(talk.lostWords)])
      else if (lost !== ASKING) write(['The engine is there again.'])
      lost = talk.lostWords
    }
    if (talk.notice && talk.notice !== notice) write([clean(talk.notice.text)])
    notice = talk.notice
    write(reading.next(talk.chat?.id ?? null, talk.chat?.turns ?? [], (id) => id.startsWith('terminal-')))
    for (const card of talk.cards) {
      const text = card.lines(CELLS).map(plain).join('\n')
      if (cards.get(card) !== text) { cards.set(card, text); write([text]) }
    }
    const isWorking = !!talk.chat?.isWorking
    if (wasWorking && !isWorking) write([talk.chat?.problem ? clean(talk.chat.problem) : `The agent is done. This chat has cost ${dollars(talk.cost.usd)} US dollars.`])
    wasWorking = isWorking
    const { dialog } = talk
    if (!dialog) asked = null
    else if (asked?.id !== dialog.id) { asked = { id: dialog.id, since: Date.now() }; write(dialogText(dialog)) }
  }
  let isLooking = false
  talk.onChange = () => {
    if (isLooking) return
    isLooking = true
    setTimeout(() => { isLooking = false; look() }, 20)
  }
  talk.onGiveBack = (text) => write([`Not sent, or left from before: ${clean(text)}`])
  prompter.onInterrupt = () => {
    if (Date.now() - pressedAt < LEAVES_WITHIN_MS) return quit()
    pressedAt = Date.now()
    if (talk.chat?.isWorking) void talk.run(() => talk.stop())
    write([talk.chat?.isWorking ? 'Stopping. Press Ctrl+C again to leave.' : 'Press Ctrl+C again to leave.'])
  }
  const onSignal = () => quit(EXIT.interrupted)
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, onSignal)

  write(['nexgile, line by line. Write a message, /help for the commands, /quit to leave. Getting ready.'])
  if (message.trim()) void talk.run(() => talk.send(withMentions(message, here.folder)))
  const start = talk.start(args.resume === undefined ? undefined : async () => chatFor(here, args.resume!)).then(async () => {
    if (args.command === 'resume' && args.resume === undefined) await submit(talk, '/resume', face)
  }).catch((error: unknown) => { failure = error; quit(EXIT.failed) })

  while (!isOver) {
    const { reply } = talk
    const line = await Promise.race([prompter.line(reply ? `${reply.prompt}: ` : '> ', { isSecret: reply?.isSecret === true }), left])
    if (isOver) break
    if (line === null) {
      // The input is at its end: what was asked for is still done
      await Promise.race([start.then(() => idle(talk)), left])
      break
    }
    if (talk.reply) {
      if (line.trim().toLowerCase() === 'cancel') await talk.run(() => talk.reply?.cancel())
      else await talk.submitReply(line)
      continue
    }
    const { dialog } = talk
    if (dialog) {
      const isMeant = asked?.id === dialog.id && Date.now() - asked.since >= SETTLES_MS
      if (isMeant && await answer(dialog, line, talk)) continue
      if (!isMeant || !dialog.isFromWork || /^\d+$/.test(line.trim())) { asked = null; look(); continue }
    }
    if (!line.trim()) continue
    talk.options.history.add(line)
    await submit(talk, withMentions(line, talk.folder), face)
  }
  look()
  isOver = true
  prompter.close()
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.off(signal, onSignal)
  if (failure !== undefined) {
    if (talk.unsent.length) process.stdout.write(`Not sent:\n${talk.unsent.join('\n')}\n`)
    throw failure
  }
  await talk.leave('')
  process.stdout.write(goodbye(talk, CELLS).slice(-1).map((one) => `${plain(one)}\n`).join(''))
  return code
}

/** Until the agent has nothing to do any more. A question that nobody can answer ends it as well. */
async function idle(talk: Talk): Promise<void> {
  for (;;) {
    if (talk.dialog) await talk.run(() => talk.dialog?.cancel())
    if (!talk.chat?.isWorking && !talk.unsent.length) return
    await new Promise((done) => { setTimeout(done, 100) })
  }
}
