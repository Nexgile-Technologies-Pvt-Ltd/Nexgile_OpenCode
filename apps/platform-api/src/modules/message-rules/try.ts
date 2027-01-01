/** "Try it" (CTL-13): what the rules make of a text and of a file, for whoever writes them. Nothing of it is kept, and the page alone sees what was found. */
import { leftOut, ruleOfFile, signsIn, SignsHere, stricter, WHY_LEFT_OUT, type CheckedText } from '@nexgile/agent-runtime/content-checks/messages'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import type { MessageFound, TriedMessage, TryMessageBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { nameOfFile, readFileText } from '../../studio/documents/given-file.ts'
import type { MessageChecks, TextOf } from './check.ts'
import type { RulesThere } from './there.ts'

/** So much of a file is looked at, and so much of it shown. */
const MOST_READ = 1_000_000
const MOST_SHOWN = 20_000

type Piece = TriedMessage['text'][number]
/** The text with its signs as pieces, so that the page can write them as it writes them in a chat. */
export function piecesOf(text: string, signs: SignsHere): Piece[] {
  const given = new Set(signs.givenIn(text))
  const pieces: Piece[] = []
  let at = 0
  for (const { start, end, sign, kind } of signsIn(text)) {
    if (!given.has(sign)) continue
    if (start > at) pieces.push(text.slice(at, start))
    pieces.push({ kind: kind as Exclude<Piece, string>['kind'], number: sign.split(' ')[1]! })
    at = end
  }
  if (at < text.length) pieces.push(text.slice(at))
  return pieces
}

/** Without a cut through a character or a sign: what is shown ends before one. */
function beginning(text: string): string {
  if (text.length <= MOST_SHOWN) return text
  const cut = signsIn(text).find(({ start, end }) => start < MOST_SHOWN && end > MOST_SHOWN)?.start ?? MOST_SHOWN
  return text.slice(0, cut).replace(/[\uD800-\uDBFF]$/, '')
}

export async function tryMessage(
  checks: MessageChecks, rules: RulesThere, extractor: () => KnowledgeExtractor, body: z.output<typeof TryMessageBody>, who: Pick<TextOf, 'orgId' | 'person' | 'signal'>,
): Promise<TriedMessage> {
  const signs = new SignsHere()
  const all: { then: CheckedText['then']; found: MessageFound[]; gaps: TriedMessage['gaps']; services: TriedMessage['services'] } = { then: 'pass', found: [], gaps: [], services: [] }
  const add = (one: MessageFound): void => {
    const known = all.found.find(({ rule, kind }) => rule.id === one.rule.id && kind === one.kind)
    if (known) known.count += one.count
    else all.found.push(one)
    all.then = all.then === 'pass' ? one.did : stricter(all.then, one.did)
  }
  const look = async (text: string, place: TextOf['place']): Promise<string> => {
    const checked = await checks.check(text, rules, { ...who, place, signs, isTried: true })
    for (const { rule, name, kind, did, count } of checked.found) add({ rule: { id: rule, name }, kind: kind as MessageFound['kind'], did, count })
    for (const gap of checked.gaps) if (!all.gaps.some((one) => one.gap === gap.gap && one.rule === gap.rule)) all.gaps.push(gap)
    for (const said of checked.services) all.services.push({ rule: rules.ready.names.get(said.rule) ?? '', said: said.said, ms: said.ms, problem: said.said === 'away' ? said.problem : null })
    return checked.text
  }

  const from = performance.now()
  let tookMs = 0
  const text = body.text.trim() === '' ? '' : await look(body.text, 'message')
  tookMs += performance.now() - from

  let file: TriedMessage['file'] = null
  if (body.file) {
    const name = nameOfFile(body.file.name)
    const rule = ruleOfFile(rules.ready, body.file.name) ?? ruleOfFile(rules.ready, name)
    if (rule) add({ rule: { id: rule.id, name: rule.name }, kind: 'file', did: rule.then, count: 1 })
    if (rule && rule.then !== 'note') file = { name, text: [leftOut(WHY_LEFT_OUT.file)], more: false }
    else if (mediaTypeOf(name).startsWith('image/')) {
      all.gaps.push({ gap: 'picture', rule: null })
      file = { name, text: null, more: false }
    } else {
      const words = await textOf(extractor, name, body.file.content, who.signal)
      if (words === null) {
        all.gaps.push({ gap: 'not_readable', rule: null })
        file = { name, text: null, more: false }
      } else {
        if (words.length > MOST_READ) all.gaps.push({ gap: 'too_large', rule: null })
        // reading a Word file is no part of the check, so it does not count in its time
        const started = performance.now()
        const checked = await look(words.slice(0, MOST_READ), 'attachment')
        tookMs += performance.now() - started
        file = { name, text: piecesOf(beginning(checked), signs), more: checked.length > MOST_SHOWN || words.length > MOST_READ }
      }
    }
  }
  return { then: all.then === 'pass' || all.then === 'note' ? 'pass' : all.then, text: piecesOf(text, signs), file, found: all.found, gaps: all.gaps, services: all.services, tookMs: Math.round(tookMs * 10) / 10 }
}

/** Null: a model would get no text of it either. */
async function textOf(extractor: () => KnowledgeExtractor, name: string, content: string, signal: AbortSignal | undefined): Promise<string | null> {
  try {
    return (await readFileText(extractor, { name, contentType: mediaTypeOf(name), bytes: Buffer.from(content, 'base64') }, signal)).text
  } catch (error) {
    if (error instanceof ApiError && error.code === 'document_unreadable') return null
    throw error
  }
}
