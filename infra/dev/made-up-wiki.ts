/**
 * What the fake model answers to the questions of a repository's wiki (WIS-3; `apps/platform-api/src/wiki/prompts.ts`): pages that are
 * made from the files in the question alone, so that the wiki of a made-up repository can be looked at and tested without a provider.
 * Each sentence says what stands in the lines that it names. Development and test only.
 */
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'

export interface WikiQuestion {
  instructions: string
  message: string
}

interface ShownFile {
  path: string
  lines: Array<{ number: number; text: string }>
}

const filesIn = (message: string): ShownFile[] =>
  [...message.matchAll(/<file path="([^"\n]+)">\n([\s\S]*?)\n<\/file>/g)].map(([, path, text]) => ({
    path: path!,
    lines: text!.split('\n').flatMap((line) => {
      const one = /^(\d+): (.*)$/.exec(line)
      return one ? [{ number: Number(one[1]), text: one[2]! }] : []
    }),
  }))

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const words = (text: string): string => text.trim().replace(/[`|[\]]/g, '').slice(0, 60).trim()
const DEFINED = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|const|def|func|fn|create table|table)\s+([\p{L}_$][\p{L}\p{N}_$.]*)/iu

/** The part of a page about one file: what is defined in it, and how it begins. */
function partOf(file: ShownFile): string {
  const at = (from: number, to = from) => `[[${file.path}:${from}${to > from ? `-${to}` : ''}]]`
  const said = file.lines.filter((line) => /[\p{L}\p{N}]/u.test(line.text))
  if (said.length === 0) return ''
  const first = said[0]!
  const named = said.flatMap((line) => {
    const name = DEFINED.exec(line.text)?.[1]
    return name ? [{ name, number: line.number }] : []
  })
  const numbers = new Set(file.lines.map((line) => line.number))
  return [
    `The file \`${nameOf(file.path)}\` begins with "${words(first.text)}". ${at(first.number)}`,
    ...(named.length > 0 ? ['', ...named.slice(0, 6).map(({ name, number }) => `- \`${name}\` is defined here. ${at(number, numbers.has(number + 1) ? number + 1 : number)}`)] : []),
  ].join('\n')
}

const headingOf = (path: string): string => nameOf(path).replace(/\.[^.]+$/, '').replace(/[-_.]+/g, ' ').replace(/^\p{L}/u, (letter) => letter.toUpperCase())

function picture(files: readonly ShownFile[]): string {
  const boxes = files.filter((file) => file.lines.length > 0).slice(0, 5)
  if (boxes.length < 2) return ''
  return ['```picture', ...boxes.slice(1).map((file, i) => `${headingOf(boxes[i]!.path)} -> ${headingOf(file.path)}: then [[${file.path}:${file.lines[0]!.number}]]`), '```'].join('\n')
}

function plan(message: string): string {
  const files = [...message.matchAll(/^- ([^\n:]+?)(?::|$)/gm)].map(([, path]) => path!).filter((path) => /\.\w+$/.test(path))
  const folders = [...message.matchAll(/^(\S+)\/ (\d+)$/gm)].map(([, folder, n]) => ({ folder: folder!, files: Number(n) }))
  const most = (kind: string) => Number(new RegExp(`at most (\\d+) (?:pages )?of the kind "${kind}"`).exec(message)?.[1] ?? 0)
  const code = folders.filter(({ folder }) => files.some((path) => path.startsWith(`${folder}/`)))
  const some = (test: RegExp, max = 6) => files.filter((path) => test.test(path)).slice(0, max)
  const page = (kind: string, title: string, about: string, of: string[]) => ({ kind, title, about, files: of })
  const data = some(/\.sql$|schema|model|migration/i)
  const routes = some(/route|api|handler|controller/i)
  return JSON.stringify({
    pages: [
      page('overview', 'Start here', 'What this is and where to begin.', [...some(/^readme/i), ...some(/^package\.json$|^pyproject|^go\.mod/), ...files.slice(0, 3)]),
      page('parts', 'How the parts fit', 'The parts and what goes between them.', code.slice(0, 6).map(({ folder }) => `${folder}/`)),
      page('setup', 'Start and test it', 'How to run it.', [...some(/^readme/i), ...some(/package\.json$|makefile|compose|\.ya?ml$/i)]),
      page('flows', 'Ways through the code', 'The main ways.', routes),
      ...(data.length > 0 ? [page('data', 'Data', 'What is stored.', data)] : []),
      ...(routes.length > 0 ? [page('interfaces', 'Interfaces', 'What others call.', routes)] : []),
      page('tasks', 'Ten usual tasks', 'Where to begin.', files.slice(0, 10)),
      ...code.slice(0, most('flow')).map(({ folder }) => page('flow', `A way through ${nameOf(folder)}`, `What happens in ${folder}.`, [`${folder}/`])),
      ...code.slice(0, most('area')).map(({ folder }) => page('area', headingOf(folder), `The files of ${folder}.`, [`${folder}/`])),
    ],
  })
}

/** Null: the question is none of a wiki. */
export function madeUpWiki({ instructions, message }: WikiQuestion): string | null {
  if (instructions.startsWith('You plan the wiki')) {
    if (!message.includes('The new files:')) return plan(message)
    const files = [...message.slice(message.indexOf('The new files:')).matchAll(/^- ([^\n:]+)/gm)].map(([, path]) => path!)
    const folder = files[0]?.slice(0, files[0].lastIndexOf('/')) ?? ''
    return JSON.stringify({ pages: folder === '' ? [] : [{ kind: 'area', title: headingOf(folder), about: `The files of ${folder}.`, files }] })
  }
  if (instructions.startsWith('You check a text about code')) return JSON.stringify({ statements: [...message.slice(message.lastIndexOf('\nStatements:')).matchAll(/^(\d+)\. /gm)].map(([, n]) => ({ n: Number(n), right: true })) })
  if (!instructions.startsWith('You write one page of the wiki')) return null
  const files = filesIn(message)
  const again = [...message.matchAll(/^- (?:"## ([^"\n]*)"|the text before the first heading)/gm)].map(([, heading]) => heading ?? '')
  const parts = files.map((file) => ({ heading: headingOf(file.path), text: partOf(file) })).filter((part) => part.text !== '')
  if (message.includes('Write ONLY these parts again') || message.includes('New files came:')) {
    const fresh = [...message.matchAll(/New files came: ([^\n]*?)\. Where/g)].flatMap(([, names]) => names!.split(', ')).map(headingOf)
    const wanted = parts.filter((part) => again.includes(part.heading) || fresh.includes(part.heading))
    const lead = again.includes('') && files[0] ? [partOf(files[0]).split('\n')[0]!] : []
    // a part with a heading that no file has is one of a person: it is offered what stands in the file whose lines changed beside it
    for (const [, heading, path] of message.matchAll(/^- "## ([^"\n]*)"; changed or gone: ([^\n]+?):\d+/gm)) {
      const file = files.find((one) => one.path === path)
      if (file && !parts.some((part) => part.heading === heading)) wanted.push({ heading: heading!, text: partOf(file) })
    }
    return [...lead, ...wanted.map((part) => `## ${part.heading}\n\n${part.text}`)].join('\n\n') || 'NOTHING'
  }
  const taken = new Set<string>()
  const lead = files.find((file) => file.lines.some((line) => /[\p{L}\p{N}]/u.test(line.text)))
  return (
    [
      lead ? partOf(lead).split('\n')[0]! : '',
      picture(files),
      ...parts
        .filter((part) => !taken.has(part.heading) && taken.add(part.heading))
        .slice(0, 12)
        .map((part) => `## ${part.heading}\n\n${part.text}`),
    ]
      .filter(Boolean)
      .join('\n\n') || 'NOTHING'
  )
}

/** The model of the local stack that is asked for a wiki (`apps/platform-api/src/wiki/model.ts`). */
export const WIKI_FAKE_MODEL = 'nexgile-fake-wiki'

/** The answer of the stack's fake model to a request in the shape of a chat completion; undefined for any other question than one of a wiki. */
export const playMadeUpWiki: FakeResponder = (body) => {
  if (body?.model !== WIKI_FAKE_MODEL || !Array.isArray(body.messages)) return undefined
  const of = (roles: readonly string[]) => body.messages.filter((message: { role?: string }) => roles.includes(message?.role ?? '')).map(messageText).join('\n\n')
  const [instructions, message] = [of(['system', 'developer']), of(['user'])]
  const content = madeUpWiki({ instructions, message })
  const tokens = (text: string) => Math.ceil(text.length / 4)
  return content === null ? undefined : { content, usage: { prompt_tokens: tokens(instructions + message), completion_tokens: tokens(content) } }
}
