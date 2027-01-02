/**
 * What an agent writes beside the text, where people decide: comments, answers and proposals.
 *
 * - https://developers.google.com/workspace/docs/api/how-tos/comments
 * - https://developers.google.com/workspace/docs/api/how-tos/suggestions
 *
 * Docs takes no key for them. So what this account has written there before is written down first, and after a lost answer only something new is ours, and
 * only where this one was to stand: another run with the same account may have written something there meanwhile.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotDone } from '../../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../../json.ts'
import { isAddress, sent } from '../../asking.ts'
import { isText } from '../../common.ts'
import type { AppFunction, AskedAnswer, FunctionParts } from '../../index.ts'
import { Draft, replaceIn, unitsOf, whereOf } from './edit.ts'
import { documentIn, isTooOld, messageIn, readDocument, Seen } from './engine.ts'
import { type Doc, type Paragraph, type Piece, type Post, type Thread, wordsOf } from './model.ts'
import { placeOfComment } from './read.ts'
import { findOf, type Hit, hitsOf, paragraphAt } from './text.ts'
import { rangeAt, typed } from './write.ts'

interface Work {
  /** What this account has written there so far that looks like this one. */
  own(doc: Doc): string[]
  /** Which of these new ones is this one, by its place. Without it, each of them is. */
  ours?(seen: Seen, fresh: readonly string[]): string[]
  /** What goes to Google. Null: it is so already, and `own` has nothing to say about it. */
  requests(seen: Seen): Json[] | null
  isProposal?: true
  /** Whether it stands where it should, for an account that Google tells no state to go out from. */
  isRight?(doc: Doc, id: string): boolean
  /** Takes away what does not. */
  away?(id: string): Json
}
/** Gives the numbers of what is new, and the document as it was read last. */
async function writeBeside(parts: FunctionParts, { own, ours, requests, isProposal, isRight, away }: Work): Promise<{ made: string[]; seen: Seen }> {
  const { known, input, turn, wait, writeDown } = parts
  const id = documentIn(input)
  await turn(`document/${id}`)
  for (let time = 1; ; time++) {
    const doc = await readDocument(parts, id, true)
    const seen = new Seen(doc, input)
    if (known !== null) {
      const fresh = own(doc).filter((one) => !(known.had as string[]).includes(one))
      const made = ours && fresh.length > 0 ? ours(seen, fresh) : fresh
      if (made.length > 0) return { made, seen }
    }
    const all = requests(seen)
    if (all === null) return { made: [], seen }
    if (time === 1 && known === null) await writeDown({ had: own(doc) })
    const control = { ...(doc.revision !== null && (time < 3 || isProposal ? { requiredRevisionId: doc.revision } : { targetRevisionId: doc.revision })), ...(isProposal && { writeMode: 'SUGGEST' }) }
    const answer = await sent(parts, 'POST', '/documents/{document}:batchUpdate', { at: 'docs', values: { document: id }, body: { requests: all, ...(Object.keys(control).length > 0 && { writeControl: control }) }, how: { takes: [400] } })
    if (answer.status !== 400) {
      const reply = isObject(answer.value) ? answer.value : {}
      if (reply.commentUpdateState === 'ALL_FAILED_UNKNOWN_REASON') throw new NotDone(`Google has taken the ${isProposal ? 'proposal' : 'comment'} and could not save it. Nothing stands in the document. Try it again later.`)
      if (seen.moved.length > 0) parts.note(`Somebody has changed the document since you read it. ${seen.moved.map(({ from, to }) => `What stood in ${from} stands in ${to} now`).join(', ')}.`)
      const made = idsIn(reply)
      if (doc.revision !== null || !isRight || made.length === 0) return { made, seen }
      // Google tells a commenter no state, so somebody can have typed in between
      const now = await readDocument(parts, id, true)
      if (isRight(now, made[0]!)) return { made, seen: new Seen(now, input) }
      await sent(parts, 'POST', '/documents/{document}:batchUpdate', { at: 'docs', values: { document: id }, body: { requests: [away!(made[0]!)] }, how: { mayRepeat: true } })
    } else if (!isTooOld(answer)) throw new NotDone(refusalOf(answer))
    if (time === 3) throw new NotDone('Somebody is writing in this document so fast that it was another one each of three times. Nothing was written into it. Try it again in a minute.')
    await wait(200 * time + Math.floor(Math.random() * 200))
  }
}
const refusalOf = (answer: AskedAnswer): string => `Google has refused it, and nothing in the document is different: ${messageIn(answer)}`
function idsIn(reply: JsonObject): string[] {
  const made = (Array.isArray(reply.replies) ? reply.replies : []).flatMap((one) => {
    if (!isObject(one)) return []
    const [thread, post] = [isObject(one.insertComment) ? one.insertComment.commentThread : null, isObject(one.addCommentReply) ? one.addCommentReply.post : null]
    return isObject(thread) && isText(thread.commentId) ? [thread.commentId] : isObject(post) && isText(post.postId) ? [post.postId] : []
  })
  const proposed = (Array.isArray(reply.suggestionResponses) ? reply.suggestionResponses : []).flatMap((one) => (isObject(one) && Array.isArray(one.createdSuggestionIds) ? one.createdSuggestionIds.filter(isText) : []))
  return [...made, ...new Set(proposed)]
}
/** More bytes than this Google does not take. */
const MOST_BYTES = 2048
function wordsFor(value: Json | undefined): string {
  const words = String(value ?? '').trim()
  if (words === '') throw new BadInput('"text" is empty.')
  const bytes = new TextEncoder().encode(words).length
  if (bytes > MOST_BYTES) throw new BadInput(`A comment has at most ${MOST_BYTES} bytes, about as many letters, and this one has ${bytes}.`)
  return words
}
/** Somebody else sees it in the comment, so what Google makes of blanks does not count. */
const isSaid = (one: string, other: string): boolean => one.replace(/\s+/g, ' ').trim() === other.replace(/\s+/g, ' ').trim()

const writeComment: AppFunction = async (parts) => {
  const { input } = parts
  const text = wordsFor(input.text)
  const mail = isText(input.for) ? input.for.trim() : null
  if (mail !== null && !isAddress(mail)) throw new BadInput(`"${startOf(mail, 100)}" is no mail address.`)
  /** The words that it is about. */
  const about = (now: Seen) => {
    const spot = now.find(input.block)
    let range: [number, number] = spot.row ? [spot.row.cells[0]!.blocks[0]!.at, spot.row.cells.at(-1)!.blocks.at(-1)!.end - 1] : [spot.block.at, spot.block.end - 1]
    let quote = spot.block.kind === 'paragraph' ? wordsOf(spot.block) : ''
    if (isText(input.words)) {
      const words = findOf(input.words)
      const { hits } = hitsOf(now, words, { spot })
      if (hits.length === 0) throw new BadInput(`"${startOf(words, 100)}" does not stand in block ${spot.name}. Nothing was written.`)
      // the first of several: a comment has one place
      const units = unitsOf(hits[0]!.paragraph)
      range = [units[hits[0]!.from]!.at, units[hits[0]!.to - 1]!.end]
      quote = wordsOf(hits[0]!.paragraph).slice(hits[0]!.from, hits[0]!.to)
    }
    if (range[1] <= range[0]) throw new BadInput(`Block ${spot.name} is empty, and a comment needs words beside which it stands.`)
    return { spot, range, quote }
  }
  const isAbout = (doc: Doc, id: string, quote: string): boolean => quote === '' || isSaid(doc.comments.find((one) => one.id === id)?.quote ?? '', quote.replaceAll('\ufffc', ''))
  let quote = ''
  const { made, seen } = await writeBeside(parts, {
    own: (doc) => doc.comments.filter(({ posts: [head] }) => head!.isMine && isSaid(head!.text, text)).map(({ id }) => id),
    ours: (now, fresh) => {
      const { spot, quote: words } = about(now)
      const block = now.marks.of(spot.row ?? spot.block)
      return fresh.filter((id) => isAbout(now.doc, id, words) && [block, null].includes(placeOfComment(now.doc, now.marks, now.doc.comments.find((one) => one.id === id)!)))
    },
    requests: (now) => {
      const { spot, range, quote: words } = about(now)
      quote = words
      return [{ insertComment: { content: text, range: rangeAt(whereOf(spot), ...range), ...(mail !== null && { assigneeEmailAddress: mail }) } }]
    },
    isRight: (doc, id) => isAbout(doc, id, quote),
    away: (commentId) => ({ deleteComment: { commentId } }),
  })
  const there = seen.doc.comments.find(({ id }) => id === made[0])
  return { document: seen.doc.id, comment: made[0] ?? null, block: there ? placeOfComment(seen.doc, seen.marks, there) : seen.marks.of(seen.find(input.block).row ?? seen.find(input.block).block) }
}

/** A comment, or a proposal, on which people answer too. */
function threadIn({ doc }: Pick<Seen, 'doc'>, value: Json | undefined): { posts: Post[]; isDone: boolean; comment: Thread | undefined; of: JsonObject } {
  const id = String(value ?? '').trim()
  const [comment, proposal] = [doc.comments.find((one) => one.id === id), doc.proposals.find((one) => one.id === id)]
  if (!comment && !proposal) throw new BadInput('The document has no such comment. "read-document" shows them with their numbers.')
  return { posts: (comment ?? proposal)!.posts, isDone: comment?.isDone ?? false, comment, of: comment ? { commentId: id } : { suggestionId: id } }
}
const answerComment: AppFunction = async (parts) => {
  const { input } = parts
  const text = wordsFor(input.text)
  const { made, seen } = await writeBeside(parts, {
    own: (doc) => threadIn({ doc }, input.comment).posts.slice(1).filter((post) => post.isMine && isSaid(post.text, text)).map(({ id }) => id),
    requests: (now) => [{ addCommentReply: { ...threadIn(now, input.comment).of, post: { content: text } } }],
  })
  return { document: seen.doc.id, comment: String(input.comment).trim(), answer: made[0] ?? null }
}
/** Settled, or open again. Doing it twice is as doing it once. */
const settled = (isDone: boolean): AppFunction => async (parts) => {
  const { input } = parts
  const text = isText(input.text) ? wordsFor(input.text) : null
  let was = false
  const { seen } = await writeBeside(parts, {
    own: () => [],
    requests: (now) => {
      const { comment, of } = threadIn(now, input.comment)
      if (!comment) throw new BadInput('This is a proposal. A person takes it over or refuses it.')
      was = comment.isDone === isDone
      return was ? null : [{ addCommentReply: { ...of, post: { ...(text !== null && { content: text }), commentAction: isDone ? 'RESOLVE' : 'REOPEN' } } }]
    },
  })
  if (was && parts.known === null) parts.note(isDone ? 'It was settled already.' : 'It was open already.')
  return { document: seen.doc.id, comment: String(input.comment).trim() }
}
const takeCommentBack: AppFunction = async (parts) => {
  const { input } = parts
  const { seen } = await writeBeside(parts, {
    own: () => [],
    requests: ({ doc }) => {
      const thread = doc.comments.find(({ id }) => id === String(input.comment).trim())
      if (!thread) return null
      if (!thread.posts[0]!.isMine) throw new BadInput('Somebody else wrote this comment, and only they can take it away. "settle-comment" settles it.')
      if (thread.posts.slice(1).some(({ isMine, text }) => !isMine && text !== '')) throw new BadInput('Somebody has answered this comment, and the answer would go with it. "settle-comment" settles it, and everything can still be read.')
      return [{ deleteComment: { commentId: thread.id } }]
    },
  })
  return { document: seen.doc.id }
}
const takeAnswerBack: AppFunction = async (parts) => {
  const { input } = parts
  const { seen } = await writeBeside(parts, {
    own: () => [],
    requests: ({ doc }) => {
      const thread = doc.comments.find(({ id }) => id === String(input.comment).trim()) ?? doc.proposals.find(({ id }) => id === String(input.comment).trim())
      const post = thread?.posts.slice(1).find(({ id }) => id === String(input.answer).trim())
      if (!thread || !post || (post.text === '' && post.action === null)) return null
      if (!post.isMine) throw new BadInput('Somebody else wrote this answer, and only they can take it away.')
      return [{ deleteCommentReply: { ...('status' in thread ? { suggestionId: thread.id } : { commentId: thread.id }), postId: post.id } }]
    },
  })
  return { document: seen.doc.id }
}

// ── Proposals ────────────────────────────────────────────────────────────────

const ownOpen = (doc: Doc): string[] => doc.proposals.filter(({ status, posts: [head] }) => status === 'OPEN' && head!.isMine).map(({ id }) => id)
/** The words of a paragraph as they would be when somebody takes these proposals over. */
const takenOver = ({ pieces }: Paragraph, ids: ReadonlySet<string>): string => {
  const isOne = ({ proposals }: Piece): boolean => proposals.some((id) => ids.has(id))
  return wordsOf({ pieces: pieces.filter((piece) => !(piece.isGone && isOne(piece))).map((piece) => (piece.isNew && isOne(piece) ? { ...piece, isNew: false } : piece)) })
}
/** Those of the proposals that say `text` at each of these places. None, when one of the places says something else: all of them go to Google as one. */
function thatSay(text: string, hits: ReadonlyArray<Pick<Hit, 'paragraph' | 'from' | 'to'>>, fresh: readonly string[]): string[] {
  const all = new Set<string>()
  for (const [paragraph, some] of Map.groupBy(hits, (hit) => hit.paragraph)) {
    const units = unitsOf(paragraph)
    const ranges = some.map(({ from, to }) => { const begin = units[from]?.at ?? paragraph.end - 1; return [begin, units[to - 1]?.end ?? begin] as const })
    const here = new Set(paragraph.pieces.filter(({ at }) => ranges.some(([begin, end]) => at >= begin && at <= end)).flatMap(({ proposals }) => proposals).filter((id) => fresh.includes(id)))
    const words = some.toSorted((a, b) => b.from - a.from).reduce((now, { from, to }) => now.slice(0, from) + text + now.slice(to), wordsOf(paragraph))
    if (takenOver(paragraph, here) !== words) return []
    for (const id of here) all.add(id)
  }
  return fresh.filter((id) => all.has(id))
}
const proposeChange: AppFunction = async (parts) => {
  const { input } = parts
  const text = typed(String(input.text ?? ''))
  let count = 0
  /** The words for which there are other ones. */
  const places = (now: Seen): Array<Pick<Hit, 'tab' | 'part' | 'paragraph' | 'from' | 'to'>> => {
    if (!isText(input.find)) {
      const { tab, part, block: paragraph } = paragraphAt(now, input.block)
      return [{ tab, part, paragraph, from: 0, to: unitsOf(paragraph).length }]
    }
    const words = findOf(input.find)
    const spot = isText(input.block) ? now.find(input.block) : undefined
    const { hits } = hitsOf(now, words, { ...(spot && { spot }), anyCase: input.anyCase === true })
    if (hits.length === 0) throw new BadInput(`"${startOf(words, 120)}" does not stand ${spot ? `in block ${spot.name}` : 'in the document'}. Nothing was proposed.`)
    return hits
  }
  const { made, seen } = await writeBeside(parts, {
    isProposal: true, own: ownOpen,
    ours: (now, fresh) => thatSay(text, places(now), fresh),
    requests: (now) => {
      const draft = new Draft(true)
      count = places(now).filter((hit) => replaceIn(draft, hit, hit.paragraph, hit.from, hit.to, text, { byWords: true })).length
      if (count === 0) throw new BadInput('These words stand there already, so there is nothing to propose.')
      return draft.finish()
    },
  })
  return { document: seen.doc.id, proposals: made, count: Math.max(count, 1) }
}
const takeProposalBack: AppFunction = async (parts) => {
  const { input } = parts
  const wanted = (Array.isArray(input.proposals) ? input.proposals : []).filter(isText)
  const { seen } = await writeBeside(parts, {
    own: () => [],
    requests: ({ doc }) => {
      const all = doc.proposals.filter(({ id }) => wanted.includes(id))
      const [other, over] = [all.find(({ posts: [head] }) => !head!.isMine), all.find(({ status }) => status !== 'OPEN')]
      if (other) throw new BadInput('Somebody else made this proposal, and only they can take it back.')
      if (over) throw new BadInput(`A person has ${over.status === 'ACCEPTED' ? 'taken over' : 'refused'} this proposal already.`)
      return all.length === 0 ? null : all.map(({ id }) => ({ deleteSuggestion: { suggestionId: id } }))
    },
  })
  return { document: seen.doc.id }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'write-comment': writeComment, 'answer-comment': answerComment, 'settle-comment': settled(true), 'open-comment-again': settled(false), 'take-comment-back': takeCommentBack, 'take-answer-back': takeAnswerBack,
  'propose-change': proposeChange, 'take-proposal-back': takeProposalBack,
}
