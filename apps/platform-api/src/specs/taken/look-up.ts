/**
 * DPH-8: what the lists of `ask_questions` name, looked up with the rights of the chat's person: the attached file, the knowledge
 * file, the page or the frame that each is of, and the words that its lines rest on. A picture that is not there, one that the
 * model of this answer cannot look at, and words that the file does not say refuse the call, with what to do about it: so a list
 * is never of a picture that nobody saw, and no quote is made up.
 */
import type { OrgTx } from '@nexgile/db'
import { isKnowledgeImageType, TAKEN_LIMITS } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { pictureFile } from '../../knowledge/pictures/store.ts'
import { checkFrame, frameDeps } from '../frames/service.ts'
import { problemText, QUOTE_PROBLEMS, QuotedFiles, type SourceReader } from '../requirement-sources.ts'
import { frameParts, type FrameParts } from './frame-parts.ts'
import type { ListPlace, NamedLine, NamedList } from './lists.ts'
import { sameBytes } from './same.ts'

const PDF = 'application/pdf'

export type LookedUp = { places: ListPlace[]; quotes: Map<NamedLine, string> } | { problem: string }

/** The frames that the lists name, read before the transaction: Figma is asked for each. */
export type NamedFrames = Map<string, { id: string; url: string; label: string; parts: FrameParts | null }>

export async function framesOfLists(deps: AppDeps, orgId: string, projectId: string, lists: readonly NamedList[], on: boolean): Promise<NamedFrames | { problem: string }> {
  const out: NamedFrames = new Map()
  for (const [i, { frame: link }] of lists.entries()) {
    if (link === undefined || out.has(link)) continue
    if (!on) return { problem: `taken[${i}].frame: frames in Figma are turned off for this organisation. Ask the person for a picture of it.` }
    const found = await checkFrame(frameDeps(deps), orgId, projectId, link)
    if ('refused' in found) return { problem: `taken[${i}].frame: ${problemText({ problem: found.refused })}` }
    out.set(link, { ...found.frame, parts: await deps.db.withOrg(orgId, (tx) => frameParts(tx, found.frame.id), { name: 'specs.taken.frame' }) })
  }
  return out
}

interface Who {
  reader: SourceReader
  projectId: string
  chatId: string
  /** Whether the model of the answer can look at pictures; null when nobody knows. */
  sees: boolean | null
}

const words = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

export async function lookUpLists(tx: OrgTx, { reader, projectId, chatId, sees }: Who, lists: readonly NamedList[], frames: NamedFrames): Promise<LookedUp> {
  const files = new QuotedFiles(tx, reader, projectId)
  await files.know(lists.flatMap((l) => (l.file ? [l.file] : [])))
  const places: ListPlace[] = []
  const quotes = new Map<NamedLine, string>()
  for (const [i, list] of lists.entries()) {
    const at = `taken[${i}]`
    const [page, picture] = [list.page ?? null, list.picture ?? null]
    const none = { version: null, page, picture, width: null, height: null }
    if (list.frame !== undefined) {
      const frame = frames.get(list.frame)!
      places.push({ ...none, from: 'frame', refId: frame.id, name: frame.label, isPicture: true, width: frame.parts?.width ?? null, height: frame.parts?.height ?? null, same: frame.url })
      continue
    }
    if (list.file === undefined) {
      const said = words((await tx.named('specs.taken.said')<{ text: string }>`
        select text from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${chatId} and role = 'person' order by created_at desc limit 20`).map((m) => m.text).join('\n'))
      for (const [k, line] of list.lines.entries()) {
        if (line.quote === undefined) continue
        if (!said.includes(words(line.quote))) return { problem: `${at}.lines[${k}].quote is not in the person's messages. Copy it word for word, or name the file that it stands in.` }
        quotes.set(line, line.quote)
      }
      places.push({ ...none, from: 'message', refId: null, name: '', isPicture: false, same: 'message' })
      continue
    }

    const known = await files.file(list.file)
    const attached = known ? null : await files.attached(list.file)
    if (!known && (!attached || attached.chatId !== chatId)) return { problem: `${at}.file: there is no such file. Name one that the person attached to this chat, or a knowledge file, by its id.` }
    const version = known ? await versionOf(tx, known.id, known.currentVersion) : null
    const { name, contentType, sha256 } = known ? { name: known.name, ...version! } : attached!
    const isImage = isKnowledgeImageType(contentType)
    if (page !== null && contentType !== PDF) return { problem: `${at}.page: only a PDF has pages that can be looked at. Leave it out.` }
    if (picture !== null) {
      if (!known) return { problem: `${at}.picture: only a knowledge file has numbered pictures. Name the page instead, or ask the person to attach the picture itself.` }
      if (!(await pictureFile(tx, known.id))?.pictures.some((p) => p.number === picture)) return { problem: `${at}.picture: ${name} has no picture ${picture}.` }
    }
    const isPicture = isImage || page !== null || picture !== null
    if (isPicture && sees === false) return { problem: `${at}: this model cannot look at pictures, so nothing can be taken from ${name}. Say so to the person, and go on with what is written.` }
    places.push({ from: known ? 'knowledge' : 'attachment', refId: list.file, version: known?.currentVersion ?? null, page, picture, name, isPicture, width: (isImage && attached?.width) || null, height: (isImage && attached?.height) || null, same: sameBytes(sha256, { page, picture }) })
    if (isPicture) continue
    const find = known ? (await files.text(known.id))?.find : attached!.find
    if (!find) return { problem: `${at}.file: ${name} has no text.` }
    for (const [k, line] of list.lines.entries()) {
      if (line.quote === undefined) return { problem: `${at}.lines[${k}] needs the quote: the sentence of ${name} that says it, word for word.` }
      const found = find(line.quote)
      if (typeof found === 'string') return { problem: `${at}.lines[${k}].quote: ${problemText({ problem: QUOTE_PROBLEMS[found] })}` }
      quotes.set(line, [...found.exact].slice(0, TAKEN_LIMITS.quoteChars).join(''))
    }
  }
  return { places, quotes }
}

async function versionOf(tx: OrgTx, fileId: string, version: number): Promise<{ contentType: string; sha256: string }> {
  const [row] = await tx.named('specs.taken.version')<{ contentType: string; sha256: string }>`
    select content_type as "contentType", sha256 from knowledge_versions where org_id = ${tx.orgId} and file_id = ${fileId} and version = ${version}`
  return row!
}

/** The lines of a frame have their place from Figma, and not from the model: the part that is called or that says what the line names. */
export function withFrameBoxes(lists: readonly NamedList[], frames: NamedFrames): NamedList[] {
  return lists.map((list) => {
    const parts = list.frame === undefined ? null : frames.get(list.frame)?.parts
    if (!parts) return list
    return { ...list, lines: list.lines.map((line) => ({ ...line, box: parts.boxOf(line.name ?? line.says ?? '') ?? undefined })) }
  })
}
