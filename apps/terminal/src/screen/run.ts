/** `nexgile` on the full screen, from its first frame to the terminal as it was before. The frame comes first: the engine starts behind it. */
import type { ReadStream, WriteStream } from 'node:tty'
import type { Args } from '../args'
import { examine } from '../commands/doctor'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import { openPage } from '../page'
import type { Output } from '../output'
import { chatFor } from '../print/run'
import { submit } from '../talk/commands'
import { openHistory } from '../talk/history'
import { Talk, type Wishes } from '../talk/talk'
import { withMentions } from '../talk/files'
import { App } from './app'
import { colorDepth, isLightGround, styler } from './colors'
import { markdown } from './markdown'
import { FullScreen } from './terminal'
import { hardWrap, type Line } from './text'

export const wishesOf = (args: Args): Wishes => ({
  ...(args.mode ? { mode: args.mode } : {}),
  ...(args.thinking ? { thinking: args.thinking } : {}),
  ...(args.model ? { model: args.model } : {}),
  ...(args.maxCostUsd !== undefined ? { costLimitUsd: args.maxCostUsd } : {}),
  ...(args.sources.length ? { sources: args.sources } : {}),
})

export function talkOf(here: Here, args: Args): Talk {
  const talk = new Talk({
    engine: here.engine,
    workspaceId: () => here.workspaceId(),
    folder: here.folder,
    branch: here.branch,
    env: here.env,
    wishes: wishesOf(args),
    isGoingOn: args.command === 'resume' || args.resume !== undefined,
    history: openHistory(here.configDir, here.folder),
    isTrusting: args.isTrusted,
    openPage,
    signIn: here.signIn,
    signInCode: here.signInCode,
  })
  // From the first frame on: an older chat does not look like an empty one until it is there
  talk.isOpening = args.resume !== undefined
  return talk
}

/** The last answer stays on the terminal, with the way back to the chat. */
export function goodbye(talk: Talk, cells: number): Line[] {
  const { chat } = talk
  if (!chat?.session.messages.some((message) => message.role === 'user')) return []
  const answer = markdown(chat.lastAnswer, cells)
  return [
    ...(answer.length ? [...answer, []] : []),
    ...(chat.isWorking ? [[{ text: 'The agent goes on with its work.', style: { tone: 'warn' as const } }]] : []),
    [{ text: 'Go on with this chat: ', style: { tone: 'quiet' } }, { text: `nexgile resume ${chat.id}` }],
  ]
}

export async function runScreen(here: Here, args: Args, output: Output, message: string): Promise<ExitCode> {
  const talk = talkOf(here, args)
  here.engine.onAsking = () => talk.onChange()
  let failure: unknown
  const depth = colorDepth(here.env)
  let paint = styler(depth, isLightGround(null, here.env) === true ? 'light' : 'dark')
  const { promise: over, resolve: leave } = Promise.withResolvers<ExitCode>()
  const screen = new FullScreen({
    input: process.stdin as ReadStream,
    output: process.stdout as WriteStream,
    paint: (text, style) => paint(text, style),
    onKey: (key) => app.key(key),
    onResize: () => app.draw(),
    onGone: () => leave(EXIT.interrupted),
  })
  const app = new App({
    talk,
    terminal: screen,
    quit: () => leave(EXIT.done),
    ...(process.platform === 'win32' ? {} : { suspend: () => suspend(screen) }),
    doctor: () => examine(here).then((report) => report.lines(Math.min(100, screen.columns))),
    ground: (answer) => {
      const isLight = isLightGround(answer, here.env)
      if (isLight === null) return
      paint = styler(depth, isLight ? 'light' : 'dark')
      screen.redraw()
      app.changed()
    },
  })
  const onSignal = () => leave(EXIT.interrupted)
  const onContinue = () => { screen.open(); screen.redraw(); app.draw() }
  // Whatever ends the program: the terminal is given back first, or nobody could read why
  const onExit = () => screen.close()
  process.on('exit', onExit)
  for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const) process.on(signal, onSignal)
  if (process.platform !== 'win32') process.on('SIGCONT', onContinue)
  try {
    screen.open()
    app.draw()
    if (depth === 'true' || depth === '256') screen.askGround()
    const isPicking = args.command === 'resume' && args.resume === undefined
    talk.start(args.resume === undefined ? undefined : async () => chatFor(here, args.resume!))
      .then(async () => {
        if (isPicking) await submit(talk, '/resume', app)
        app.changed()
      })
      .catch((error: unknown) => { failure = error; leave(EXIT.failed) })
    if (message.trim()) {
      app.editor.remember(message)
      void talk.run(() => talk.send(withMentions(message, here.folder)))
    }
    const code = await over
    if (failure !== undefined) throw failure
    await talk.leave(app.editor.text)
    return code
  } finally {
    app.close()
    screen.close()
    process.off('exit', onExit)
    process.off('SIGCONT', onContinue)
    if (failure === undefined) output.lines(goodbye(talk, output.cells))
    // What waits in the box or was not sent yet is not lost with the window
    else for (const text of [...talk.unsent, app.editor.text].filter(Boolean)) output.lines([...hardWrap(text, output.cells), []])
  }
}

/** Ctrl+Z: back to the shell, which wakes the program with `fg`. */
function suspend(screen: FullScreen): void {
  screen.close()
  process.kill(process.pid, 'SIGSTOP')
}
