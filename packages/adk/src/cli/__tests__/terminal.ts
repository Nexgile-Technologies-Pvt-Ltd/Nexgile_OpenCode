/** The commands with a person who answers. `main.ts` gives them a real terminal: `map-approve.test.ts` tries that with one. */
import type { Surroundings } from '../command.ts'
import { CommandError, EXIT } from '../exit.ts'
import { run } from '../run.ts'

export interface Typed {
  exit: number
  out: string
  error: string
  /** What the person was asked, with everything that was shown before. */
  asked: string[]
}

/** Each answer is typed when a question comes. A function sees the question first. `null` is Ctrl+C. */
export async function typeInto(cwd: string, args: string[], answers: ReadonlyArray<string | null | ((question: string) => string)>, env: Surroundings['env'] = {}): Promise<Typed> {
  let [out, error] = ['', '']
  const asked: string[] = []
  const left = [...answers]
  const ask = async (question: string): Promise<string> => {
    asked.push(error + question)
    error = ''
    const answer = left.shift()
    if (answer === undefined) throw new Error(`Nobody has an answer to: ${question}`)
    if (answer === null) throw new CommandError(EXIT.stopped, 'stopped', 'Stopped.')
    return typeof answer === 'string' ? answer : answer(question)
  }
  const exit = await run(args, { cwd, env: { NEXGILE_DEBUG: '1', ...env }, ask, windows: process.platform === 'win32', listen: null, untilStopped: () => new AbortController().signal }, { out: (text) => (out += text), error: (text) => (error += text) })
  if (left.length > 0) throw new Error(`${left.length} answers were not asked for: ${out}${error}`)
  return { exit, out, error, asked }
}
