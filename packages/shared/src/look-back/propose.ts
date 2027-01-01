/**
 * The proposals that a program makes from the record alone (WIS-6): they are there without a model, and cost nothing.
 *
 * - A command failed because something was not there, then something else ran, then it went through: "Before X, run Y".
 * - A database was not there, or a program was not installed: the environment.
 * - A person said how it is always to be: a line for the instructions, in their words.
 * - The first message left something out that a later one said: a better way to ask.
 */
import { SIDE_SERVICE_NAMES, type SideServiceKind } from '@nexgile/protocol/side-services'
import { orderIn } from '../memory/tidy/find.ts'
import { asksForWork, promptHintFor, saysPart, type PromptPart } from '../prompt-hints/hints.ts'
import { isTestCommand } from '../threads/test-output.ts'
import { proposed, type Proposal, type ProposalKind } from './proposal.ts'
import { detoursOf, hasFailed, oneLine, placeOf, plainCommand, wordOf, type Failure, type Step } from './record.ts'
import { saysNo } from './says-no.ts'

const REFUSED = /ECONNREFUSED|connection refused|could not connect|can(?:no|')t connect|unable to connect|connect: |is the server running/i
const SERVICES: readonly [SideServiceKind, RegExp][] = [
  ['postgres', /:5432\b|port 5432\b|postgres|psql/i],
  ['mysql', /:3306\b|port 3306\b|mysql|mariadb/i],
  ['redis', /:6379\b|port 6379\b|redis/i],
]
/** Something that the command needs was not there. */
const NOT_THERE = /not found|no such file|cannot find|can't find|could not find|not (?:set|defined|installed|running|initiali[sz]ed)|missing|is required|does not exist/i

/** Programs that a workspace may lack, and the Debian packages that bring them. */
const PACKAGES: Readonly<Record<string, string>> = {
  jq: 'jq', rg: 'ripgrep', convert: 'imagemagick', magick: 'imagemagick', pdftotext: 'poppler-utils', pdftoppm: 'poppler-utils', ffmpeg: 'ffmpeg', psql: 'postgresql-client', make: 'make',
  gcc: 'build-essential', 'g++': 'build-essential', cc: 'build-essential', sqlite3: 'sqlite3', dot: 'graphviz', unzip: 'unzip', zip: 'zip', tree: 'tree', rsync: 'rsync', shellcheck: 'shellcheck',
  cmake: 'cmake', protoc: 'protobuf-compiler', 'redis-cli': 'redis-tools', mysql: 'default-mysql-client', xmllint: 'libxml2-utils', bc: 'bc', gettext: 'gettext', msgfmt: 'gettext', pandoc: 'pandoc',
  tesseract: 'tesseract-ocr', libreoffice: 'libreoffice', soffice: 'libreoffice', nc: 'netcat-openbsd', dig: 'dnsutils', lsof: 'lsof', java: 'default-jdk', javac: 'default-jdk', php: 'php-cli', ruby: 'ruby',
}
const NO_PROGRAM = /(?:^|[\s:])([\w+.-]{1,30}): (?:command )?not found|command not found: ([\w+.-]{1,30})|spawn ([\w+.-]{1,30}) ENOENT/i

const ALWAYS = new RegExp([
  String.raw`\b(?:always|never|from now on|in (?:the )?future|every time)\b`,
  String.raw`(?<!\p{L})(?:immer|niemals|nie|ab jetzt|künftig|in zukunft|toujours|jamais|désormais|siempre|nunca|a partir de ahora|sempre|d['’]ora in poi|a partir de agora)(?!\p{L})`,
  '总是|从现在起|以后都|永远不要|いつも|必ず|今後|항상|절대|앞으로',
].join('|'), 'iu')

/** How much an agent may do is set in the settings, never by a line for the instructions. */
const ABOUT_RIGHTS = /approv|permi(?:t|ss)|\b(?:ask|frag|pregunt|demand|chied|pergunt)|genehmig|erlaub|freigab|autoris|autoriz|aprob|aprova|批准|许可|询问|承認|許可|聞かな|승인|허락|묻지/i

const LINE_CHARS = 200

/** What a failure said, whole enough to find an address or a name in it. */
const saidBy = ({ step }: Failure): string => (step.message.toolResult ?? step.message.content).slice(-20_000)

export function serviceIn(output: string): SideServiceKind | undefined {
  const lines = output.split('\n').filter(line => REFUSED.test(line.slice(0, 1_000)))
  return SERVICES.find(([, named]) => lines.some(line => named.test(line.slice(0, 1_000))))?.[0]
}

function packageIn(output: string): string | undefined {
  for (const line of output.split('\n')) {
    const found = NO_PROGRAM.exec(line.slice(0, 500))
    const name = found?.[1] ?? found?.[2] ?? found?.[3]
    if (name && Object.hasOwn(PACKAGES, name.toLowerCase())) return PACKAGES[name.toLowerCase()]
  }
  return undefined
}

/** The command that ran before a failed one went through at last, where the failed one lacked something. */
function helped(steps: readonly Step[], failures: readonly Failure[]): string | undefined {
  const last = failures.at(-1)!
  const command = plainCommand(wordOf(last.step.message.toolInput, 'command'))
  if (!command || !(REFUSED.test(saidBy(last)) || NOT_THERE.test(saidBy(last)))) return undefined
  const after = steps.slice(steps.indexOf(last.step) + 1)
  const good = after.findIndex(({ message }) => plainCommand(wordOf(message.toolInput, 'command')) === command && !hasFailed(message))
  if (good < 0) return undefined
  const between = after.slice(0, good).flatMap(({ message, does }) => {
    const ran = oneLine(plainCommand(wordOf(message.toolInput, 'command')))
    return ran && does === 'run' && !hasFailed(message) && !isTestCommand(ran) && !/^(?:git|gh|echo|sleep|kill|pkill|rm|mv|cp|curl|export)\b/.test(ran) ? [ran] : []
  })
  const first = between.at(-1)
  return first && first.length <= 120 && command.length <= 120 && !/[`\n]/.test(first + command) ? first : undefined
}

/** The sentence of a person that says how it always is. */
function lastingIn(message: string): string | undefined {
  const sentence = message.slice(0, 2_000).split(/(?<=[.!?。！？])\s+|\n+/).map(oneLine).find(one => ALWAYS.test(one))
  return sentence && sentence.length >= 12 && sentence.length <= LINE_CHARS && !ABOUT_RIGHTS.test(sentence) && !orderIn(sentence) ? sentence : undefined
}

export function proposeFrom(steps: readonly Step[], offered: readonly ProposalKind[]): Proposal[] {
  const found: Proposal[] = []
  const failures = detoursOf(steps)
  const isOffered = (kind: ProposalKind) => offered.includes(kind)
  for (const failed of failures) {
    const last = failed.at(-1)!
    const at = placeOf(last.step)
    const command = plainCommand(wordOf(last.step.message.toolInput, 'command'))
    const first = helped(steps, failed)
    if (first && isOffered('instructions')) found.push(proposed({ kind: 'instructions', at, text: `Before \`${command}\`, run \`${first}\`.`, line: { says: 'run_first', command, first }, by: 'record' }))
    const service = serviceIn(saidBy(last))
    if (service && isOffered('environment')) found.push(proposed({ kind: 'environment', at, text: `Start ${SIDE_SERVICE_NAMES[service]} with the workspace`, service, by: 'record' }))
    else if (service && !first && isOffered('instructions')) found.push(proposed({ kind: 'instructions', at, text: `\`${command}\` needs ${SIDE_SERVICE_NAMES[service]}: start it first.`, line: { says: 'needs_service', command, service }, by: 'record' }))
  }
  if (isOffered('environment')) {
    for (const step of steps) {
      const { message } = step
      const name = message.role === 'tool' && message.toolResult && wordOf(message.toolInput, 'command') ? packageIn(message.toolResult.slice(-20_000)) : undefined
      if (name) found.push(proposed({ kind: 'environment', at: placeOf(step), text: `Install ${name} in the environment`, packages: [name], by: 'record' }))
    }
  }
  const said = steps.filter(({ kind }) => kind === 'task' || kind === 'user')
  for (const step of said.slice(1)) {
    const { message } = step
    const line = saysNo(message.content) ? lastingIn(message.content) : undefined
    if (line && isOffered('instructions')) found.push(proposed({ kind: 'instructions', at: placeOf(step), text: line, by: 'record' }))
  }
  const later = isOffered('ask') && said[0] ? laterSaid(said) : undefined
  if (later) found.push(later)
  return found
}

/** What each part is called in the English text; the page has its own words for it. */
const PARTS: Readonly<Record<PromptPart, string>> = {
  repository: 'which code it is about', problem: 'what goes wrong', result: 'what it should be like afterwards', place: 'which page, file or part it is about', check: 'how to see that it is done',
}

/** The first message left out something, and one of the next two said it: as a correction, or as an answer that is no new work. */
function laterSaid(said: readonly Step[]): Proposal | undefined {
  const first = said[0]!.message.content
  const hint = promptHintFor(first)
  if (!hint || hint.asks === 'repository') return undefined
  for (const step of said.slice(1, 3)) {
    const later = step.message.content.trim()
    const part = hint.form.find(missing => saysPart(later, missing))
    if (!part) continue
    const isAnswer = !asksForWork(later) && !later.includes('?') && !GOES_ON.test(later) && !promptHintFor(`${first.trim().replace(/[.!?]*$/, '')}, ${later}`)
    if (saysNo(later) || isAnswer) return proposed({ kind: 'ask', at: placeOf(step), text: `Say in the first message ${PARTS[part]}.`, part, by: 'record' })
  }
  return undefined
}
/** A thank-you, or the next thing. */
const GOES_ON = /^(?:thanks|thank you|great|perfect|good|nice|well done|now|next|also|then|danke|super|prima|gut|jetzt|nun|außerdem|als nächstes)(?!\p{L})/iu
