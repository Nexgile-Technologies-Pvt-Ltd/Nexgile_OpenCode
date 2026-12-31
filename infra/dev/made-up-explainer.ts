/**
 * What the fake model answers when the page of a pull request asks for its explanation (PRQ-4; `apps/platform-api/src/pull-requests/explain/question.ts`): an
 * answer that is made from the changed lines in the question alone, so that the page can be looked at and tested without a provider. Each sentence says what
 * stands in the lines that it names, but one: that one names lines that nobody has, as a real model does now and then, and must never be shown.
 * Development and test only.
 */
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'

interface ShownFile {
  path: string
  came: Array<{ number: number; text: string }>
  went: Array<{ number: number; text: string }>
}

export const filesIn = (message: string): ShownFile[] =>
  [...message.matchAll(/<file path="([^"\n]+)">\n([\s\S]*?)\n<\/file>/g)].map(([, path, text]) => {
    const lines = (sign: string) => text!.split('\n').flatMap((line) => {
      const one = /^([+-]?)(\d+): (.*)$/.exec(line)
      return one && one[1] === sign && /[\p{L}\p{N}]/u.test(one[3]!) ? [{ number: Number(one[2]), text: one[3]! }] : []
    })
    return { path: path!, came: lines('+'), went: lines('-') }
  })

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
export const words = (text: string): string => text.trim().replaceAll('`', "'").slice(0, 60).trim()
const isTest = (path: string): boolean => /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\./.test(path)
const DEFINED = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|const|def|func|fn|create table|table)\s+([\p{L}_$][\p{L}\p{N}_$.]*)/iu
/** The lines from the first one, as long as each is the next. */
export const run = (lines: ShownFile['came']): string => {
  let last = lines[0]!.number
  for (const { number } of lines.slice(1)) if (number === last + 1) last = number
  return last > lines[0]!.number ? `${lines[0]!.number}-${last}` : String(lines[0]!.number)
}

/** Null: the question is none about a pull request. */
export function madeUpExplanation({ instructions, message }: { instructions: string; message: string }): string | null {
  if (!instructions.startsWith('You explain a pull request')) return null
  const files = filesIn(message)
  const title = /<title>([^\n]*)<\/title>/.exec(message)?.[1] ?? ''
  const changed = files.filter((f) => f.came.length + f.went.length > 0)
  const said = changed.map((f) => {
    const defined = f.came.flatMap((l) => {
      const name = DEFINED.exec(l.text)?.[1]
      return name ? [{ name, number: l.number }] : []
    })
    const lines = [...(f.came.length > 0 ? [`${f.path}:${run(f.came)}`] : []), ...(f.went.length > 0 && f.came.length === 0 ? [`${f.path}:old ${run(f.went)}`] : [])]
    const text = defined.length > 0 ? `\`${nameOf(f.path)}\` now defines ${defined.slice(0, 3).map((d) => `\`${d.name}\``).join(', ')}.`
      : f.came.length > 0 ? `\`${nameOf(f.path)}\` now says "${words(f.came[0]!.text)}".` : `\`${nameOf(f.path)}\` no longer says "${words(f.went[0]!.text)}".`
    return { path: f.path, text, lines }
  })
  const names = [...new Set(changed.map((f) => folderOf(f.path)))].sort((a, b) => Number(isTest(`${a}/`)) - Number(isTest(`${b}/`)))
  const tested = changed.filter((f) => isTest(f.path)).map((f) => nameOf(f.path).split('.')[0])
  const code = changed.filter((f) => !isTest(f.path) && /\.(?:tsx?|jsx?|py|go|rb|java|cs)$/.test(f.path) && f.came.length > 0)
  return JSON.stringify({
    what: [
      ...(said[0] ? [{ text: `The change is called "${words(title)}": ${said[0].text}`, lines: said[0].lines }] : []),
      ...said.slice(1, 5).map(({ text, lines }) => ({ text, lines })),
      ...(changed[0] ? [{ text: 'This sentence names lines that nobody has.', lines: [`${changed[0].path}:900001-900002`] }] : []),
    ],
    order: names.map((folder, i) => ({
      name: folder === '' ? 'The files at the top' : `${folder.split('/').at(-1)!.replace(/[-_]+/g, ' ').replace(/^\p{L}/u, (l) => l.toUpperCase())}`,
      why: i === 0 ? 'The other files build on it.' : isTest(`${folder}/`) ? 'They show how it is meant.' : 'It uses what stands above.',
      files: folder === '' ? changed.filter((f) => folderOf(f.path) === '').map((f) => f.path) : [`${folder}/`],
    })),
    risks: code.flatMap((f) => f.came.filter((l) => /\b(?:delete|drop|refund|send|charge)\w*\b/i.test(l.text)).slice(0, 1).map((l) => ({ text: `\`${words(l.text)}\` runs a second time when it is called twice.`, lines: [`${f.path}:${l.number}`] }))).slice(0, 3),
    untested: code.filter((f) => !tested.includes(nameOf(f.path).split('.')[0])).slice(0, 3).map((f) => ({ text: `No changed test speaks of \`${nameOf(f.path)}\`.`, lines: [`${f.path}:${f.came[0]!.number}`] })),
  })
}

/** The model of the local stack that explains pull requests (`apps/platform-api/src/pull-requests/env.ts`). */
export const EXPLAINER_FAKE_MODEL = 'nexgile-fake-explainer'

/** The answer of the stack's fake model to a request in the shape of a chat completion; undefined for any other question. */
export const playMadeUpExplainer: FakeResponder = (body) => {
  if (body?.model !== EXPLAINER_FAKE_MODEL || !Array.isArray(body.messages)) return undefined
  const of = (roles: readonly string[]) => body.messages.filter((message: { role?: string }) => roles.includes(message?.role ?? '')).map(messageText).join('\n\n')
  const [instructions, message] = [of(['system', 'developer']), of(['user'])]
  const content = madeUpExplanation({ instructions, message })
  const tokens = (text: string) => Math.ceil(text.length / 4)
  return content === null ? undefined : { content, usage: { prompt_tokens: tokens(instructions + message), completion_tokens: tokens(content) } }
}
