/**
 * What the fake model answers when somebody asks about a pull request (PRQ-5; `apps/platform-api/src/pull-requests/ask/question.ts`), made from the question and
 * the lines that came with it. When a word of the question stands in the name of a file that it was not shown, it asks for that file first, as a real model does.
 * One of the places that it names is of lines that nobody has, and must never be shown. "a poem" in the question gets words that cannot be used.
 * Development and test only.
 */
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { filesIn, nameOf, run, words } from './made-up-explainer.ts'

const between = (message: string, tag: string): string => new RegExp(`<${tag}(?: [^>\\n]*)?>\\n([\\s\\S]*?)\\n</${tag}>`).exec(message)?.[1] ?? ''

/** Null: the question is none about a pull request. */
export function madeUpAnswer({ instructions, message }: { instructions: string; message: string }): string | null {
  if (!instructions.startsWith('You answer a question of a person who reviews a pull request')) return null
  const question = between(message, 'question')
  if (/\ba poem\b/i.test(question)) return 'Roses are red.'
  const files = filesIn(message)
  const read = [...message.matchAll(/<source path="([^"\n]+)">\n(\d+): ([^\n]*)/g)].map(([, path, number, text]) => ({ path: path!, number: Number(number), text: text! }))
  const asked = new Set(question.toLowerCase().match(/\p{L}{4,}/gu) ?? [])
  const wanted = between(message, 'names').split('\n').filter((path) => path && !files.some((f) => f.path === path) && nameOf(path).toLowerCase().split(/[^\p{L}]+/u).some((part) => asked.has(part)))
  if (read.length === 0 && wanted.length > 0 && !message.includes('No more files can be read.')) return JSON.stringify({ read: wanted.slice(0, 3) })

  const marked = /<marked place="([^"\n]+)">/.exec(message)?.[1] ?? null
  const file = files.find((f) => marked?.startsWith(`${f.path}:`)) ?? files.find((f) => f.came.length > 0) ?? files[0]
  const came = file && file.came.length > 0 ? { place: marked ?? `${file.path}:${run(file.came)}`, text: marked ? between(message, 'marked').split('\n')[0]! : file.came[0]!.text } : null
  const says = [
    ...(came ? [{ text: `${marked ? 'The lines that you marked say' : `\`${nameOf(file!.path)}\` now says`} "${words(came.text)}" [1].`, place: came.place }] : [{ text: 'The change shows no lines that say it.', place: null }]),
    ...read.slice(0, 2).map((r) => ({ text: `\`${nameOf(r.path)}\`, which this change does not touch, begins with "${words(r.text)}" [${came ? 2 : 1}].`, place: `${r.path}:${r.number}` })),
  ]
  return JSON.stringify({
    answer: [...says.map((s) => s.text), 'I did not search the whole repository.'].join(' '), places: [...says.flatMap((s) => s.place ?? []), `${file?.path ?? 'nobody.ts'}:900001`],
  })
}

/** The model of the local stack that answers questions about pull requests (`apps/platform-api/src/pull-requests/review/env.ts`). */
export const ANSWERER_FAKE_MODEL = 'nexgile-fake-answerer'

/** The answer of the stack's fake model to a request in the shape of a chat completion; undefined for any other question. */
export const playMadeUpAnswerer: FakeResponder = (body) => {
  if (body?.model !== ANSWERER_FAKE_MODEL || !Array.isArray(body.messages)) return undefined
  const of = (roles: readonly string[]) => body.messages.filter((message: { role?: string }) => roles.includes(message?.role ?? '')).map(messageText).join('\n\n')
  const [instructions, message] = [of(['system', 'developer']), of(['user'])]
  const content = madeUpAnswer({ instructions, message })
  const tokens = (text: string) => Math.ceil(text.length / 4)
  return content === null ? undefined : { content, usage: { prompt_tokens: tokens(instructions + message), completion_tokens: tokens(content) } }
}
