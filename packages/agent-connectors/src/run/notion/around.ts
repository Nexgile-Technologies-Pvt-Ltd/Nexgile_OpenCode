/**
 * What stands around the pages of Notion: a copy of one, the people of the workspace, and answers in a discussion.
 *
 * - https://developers.notion.com/reference/post-page, read on 31 December 2026: "any valid page ID can be used as the template_id"
 * - https://developers.notion.com/reference/get-users
 * - https://developers.notion.com/guides/data-apis/working-with-comments
 */
import { BadInput, NotYet } from '../../calls/fill.ts'
import type { JsonObject } from '../../json.ts'
import { beforeIn, inAnswer, isText, NOTHING_BEGUN } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { richFrom } from '../texts/notion.ts'
import { LETTERS_ONLY, meantTree } from '../texts/there.ts'
import {
  type Asks, asTitle, dashed, databaseIn, Everybody, get, idOf, idsOf, inDatabase, lettersIn, linked, maybe, msOf, namedBy, newOnes, one, ourselves, pageAt, pageId, pageIn, pagesOf, pageTitle, partOf, personFrom, post, sinceAttempt, sourceAt, sourceId, sourceOf, textAt, titleIn, titleOf, underPage, UUID,
} from './shared.ts'

// ── A copy ────────────────────────────────────────────────────────────────────

/** So often it is asked whether the copy is filled, and so long the pauses are. Few pages need longer than some seconds. */
const PAUSES_MS = [1_000, 2_000, 3_000, 4_000]
const isFilled = async (parts: Asks, page: string): Promise<boolean> => (await textAt(parts, page)).markdown.trim() !== ''
type Target = { parent: JsonObject; made(title: string): () => Promise<JsonObject[]> }
/** Beside the page itself, unless somebody says where. */
async function targetOf(parts: FunctionParts, page: JsonObject): Promise<Target> {
  const { input } = parts
  if (isText(input.toPage) && isText(input.toDatabase)) throw new BadInput('Say "toPage" or "toDatabase", and not both.')
  const [source, above] = [isText(input.toPage) ? null : sourceOf(page), isText(input.toDatabase) ? null : (isText(input.toPage) ? pageIn(input, 'toPage') : partOf(page.parent, 'page_id'))]
  if (isText(input.toDatabase) || source !== null) {
    const found = await sourceAt(parts, isText(input.toDatabase) ? databaseIn(input, 'toDatabase') : { id: source!, isAddress: false })
    const kind = { kind: sourceId(found), title: titleOf(found), fields: [] }
    return { parent: { type: 'data_source_id', data_source_id: sourceId(found) }, made: (title) => inDatabase(parts, kind, title) }
  }
  if (!isText(above)) throw new BadInput('This page stands below no other page, so say where the copy goes: "toPage" or "toDatabase".')
  return { parent: { type: 'page_id', page_id: above }, made: () => underPage(parts, above) }
}
const copyPage: AppFunction = async (parts) => {
  const { input, known, writeDown, wait } = parts
  const page = await pageAt(parts, pageIn(input))
  if (page.in_trash === true) throw new BadInput('This page is in the trash. "restore-page" takes it out.')
  const title = input.title === undefined ? titleIn(pageTitle(page) || 'Untitled') : titleIn(input.title)
  let copy = isText(known?.made) ? await pageAt(parts, known.made) : null
  if (copy === null) {
    const { parent, made } = await targetOf(parts, page)
    const before = idsOf(await newOnes(parts, { title, text: undefined, made: made(title) }))
    await writeDown({ before })
    copy = one(await post(parts, { path: '/pages' }, { parent, properties: { title: asTitle(title) }, template: { type: 'template_id', template_id: pageId(page) } }))
    await writeDown({ before, made: pageId(copy) })
  }
  // "The page is returned as blank initially", and Notion fills it in the background
  if (await isFilled(parts, pageId(page))) {
    let isThere = await isFilled(parts, pageId(copy))
    for (const pause of PAUSES_MS) {
      if (isThere) break
      await wait(pause)
      isThere = await isFilled(parts, pageId(copy))
    }
    if (!isThere) throw new NotYet('Notion has made the copy and still fills it.')
  }
  return linked(copy)
}
const copiedPage: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const page = await pageAt(parts, pageIn(input))
  const title = input.title === undefined ? titleIn(pageTitle(page) || 'Untitled') : titleIn(input.title)
  const before = beforeIn(known)
  const found = isText(known.made) ? [await pageAt(parts, known.made)] : (await newOnes(parts, { title, text: undefined, made: (await targetOf(parts, page)).made(title) })).filter((each) => !before.has(pageId(each)))
  const isWhole = !(await isFilled(parts, pageId(page)))
  const all: JsonObject[] = []
  for (const each of found) {
    // it is there and still empty: another one would be one too many, so somebody looks again
    if (!isWhole && !(await isFilled(parts, pageId(each)))) throw new NotYet('Notion has made the copy and still fills it.')
    all.push(linked(isText(each.url) ? each : await pageAt(parts, pageId(each))))
  }
  return { found: all }
}

// ── People ────────────────────────────────────────────────────────────────────

const listPeople: AppFunction = async (parts) => {
  const { input, limit } = parts
  const words = isText(input.words) ? input.words.trim().toLowerCase() : ''
  const isWanted = (user: JsonObject): boolean => {
    const { name, mail } = personFrom(user)
    return (input.alsoPrograms === true || user.type !== 'bot') && (words === '' || [name, mail].some((each) => each?.toLowerCase().includes(words)))
  }
  const found = await pagesOf(parts, { path: '/users' }, {}, { most: limit + 1, isWanted })
  return { people: found.slice(0, limit + 1).map((user) => ({ person: idOf(user), name: personFrom(user).name, mail: personFrom(user).mail, isProgram: user.type === 'bot' })) }
}

// ── Answers ───────────────────────────────────────────────────────────────────

/** The page around a comment, which can stand at the page itself or at one of its blocks. */
export async function pageOfComment(parts: Asks, comment: JsonObject): Promise<string> {
  let parent = (comment.parent as JsonObject | undefined) ?? {}
  for (let steps = 0; steps < 20; steps++) {
    if (isText(parent.page_id)) return parent.page_id
    if (!isText(parent.block_id)) break
    parent = (one(await get(parts, { path: '/blocks/{block}', values: { block: parent.block_id } })).parent as JsonObject | undefined) ?? {}
  }
  throw new BadInput('This comment stands in no page.')
}
interface Answer { page: string; at: string; thread: string; rich: JsonObject[] }
async function answerIn(parts: Pick<FunctionParts, 'input' | 'ask'>): Promise<Answer> {
  const given = isText(parts.input.comment) ? parts.input.comment.trim() : ''
  if (!UUID.test(given)) throw new BadInput('"comment" has to be the number of a comment, as "read-comments" gives it.')
  const [tree, page] = [meantTree(String(parts.input.text), LETTERS_ONLY), pageIn(parts.input)]
  const rich = richFrom(tree, await namedBy(new Everybody(parts), tree))
  if (rich.length === 0) throw new BadInput('"text" has no word in it.')
  const found = one(await get(parts, { path: '/comments/{comment}', values: { comment: dashed(given) } }))
  if ((await pageOfComment(parts, found)) !== page) throw new BadInput('This comment stands at another page.')
  return { page, at: String(partOf(found.parent, 'block_id') ?? page), thread: inAnswer(found.discussion_id as string | undefined, 'the number of the talk that the comment is in'), rich }
}
async function sameAnswers(parts: Asks & Pick<FunctionParts, 'run'>, { at, thread, rich }: Answer): Promise<string[]> {
  const [us, since] = [await ourselves(parts), sinceAttempt(parts.run)]
  const all = await pagesOf(parts, { path: '/comments' }, { block_id: at }, { isWanted: (each) => each.discussion_id === thread && us.has(idOf(each.created_by) ?? '') && msOf(each.created_time) >= since })
  return idsOf(all.filter((each) => lettersIn(each.rich_text ?? null) === lettersIn(rich)))
}
const answerComment: AppFunction = async (parts) => {
  const answer = await answerIn(parts)
  await parts.writeDown({ before: await sameAnswers(parts, answer) })
  return { page: answer.page, comment: idOf(one(await post(parts, { path: '/comments' }, { discussion_id: answer.thread, rich_text: answer.rich }))), thread: answer.thread }
}
const answered: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const [answer, before] = [await answerIn(parts), beforeIn(parts.known)]
  return { found: (await sameAnswers(parts, answer)).filter((id) => !before.has(id)).map((comment) => ({ page: answer.page, comment, thread: answer.thread })) }
}
/** For the ones who take a comment away: one at a block stands at the page around it. */
export const isAtPage = async (parts: Asks, comment: JsonObject, page: string): Promise<boolean> => partOf(comment.parent, 'page_id') === page || (isText(partOf(comment.parent, 'block_id')) && (await maybe(() => pageOfComment(parts, comment))) === page)

export const AROUND_RUN: Readonly<Record<string, AppFunction>> = { 'copy-page': copyPage, 'copied-page': copiedPage, 'list-people': listPeople, 'answer-comment': answerComment, 'answered-comment': answered }
