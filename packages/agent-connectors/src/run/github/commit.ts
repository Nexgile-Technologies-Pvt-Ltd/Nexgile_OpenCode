/**
 * Several files as one commit, with the parts of which Git makes one: https://docs.github.com/en/rest/git
 *
 * First comes what nobody sees: the content of the files, a tree that names them, and the commit. Only then the branch is moved on to it, in one step.
 * So a commit stands there completely or not at all, whatever goes wrong before. And GitHub moves the branch only when nobody else has done it meanwhile
 * (`force: false`), so nothing of theirs is lost.
 *
 * GitHub makes a text itself when the tree brings it along. Everything else takes a request of its own.
 */
import { BadInput } from '../../calls/fill.ts'
import { isObject, type JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { list, MOST_BYTES, nameOf, REPO_PATH, repoOf } from './common.ts'
import { base64Of, gitName, newBytes, plainText, wayTo } from './files.ts'
import { noSecretIn, notMain, ownBranch, ownFile } from './guard.ts'
import { canBeChanged, placeOf, stillAt } from './place.ts'

const MOST_CHANGED = 100
/** So many characters stand in the request for the tree, and longer texts go one by one. */
const MOST_IN_A_TEXT = 200_000
const MOST_IN_THE_TREE = 2_000_000
/** After so many files, it is written down how far this is: GitHub may say "later" in the middle of it. */
const NOTED_EACH = 10

interface Change {
  way: string
  /** Null: it goes away. */
  bytes: Uint8Array | null
  text: string | null
}
interface There {
  mode: number
  type: string
  oid: string
}
const [LINK, PROGRAM] = [0o120000, 0o100755]

async function changesIn(input: JsonObject, file: FunctionParts['file']): Promise<Change[]> {
  const all = list<JsonObject>(input.files)
  if (all.length === 0 || all.length > MOST_CHANGED) throw new BadInput(`"files" has to name 1 to ${MOST_CHANGED} files.`)
  const changes: Change[] = []
  const names = new Set<string>()
  let size = 0
  for (const one of all) {
    const { way } = wayTo(one.path)
    if (names.has(way)) throw new BadInput(`"files" names "${way}" twice.`)
    names.add(way)
    if (one.gone === true && (one.text !== undefined || one.file !== undefined)) throw new BadInput(`"${way}" has a content, and "gone" says that it goes away: one of the two.`)
    const bytes = one.gone === true ? null : await newBytes({ input: one, file })
    size += bytes?.length ?? 0
    if (size > MOST_BYTES) throw new BadInput(`All files together have more than ${MOST_BYTES / 1_000_000} MB. Make more than one commit.`)
    changes.push({ way, bytes, text: bytes && plainText(bytes) })
  }
  for (const { way } of changes) for (const folder of foldersOf(way)) if (names.has(folder)) throw new BadInput(`"files" names "${folder}" as a file, and as the folder of "${way}".`)
  return changes
}
/** `docs/guide/start.md` is in `docs` and in `docs/guide`. */
const foldersOf = (way: string): string[] => way.split('/').slice(0, -1).map((_, at, all) => all.slice(0, at + 1).join('/'))

/** The branch as it is now, with what stands in each folder that the commit touches. */
async function branchNow(parts: Pick<FunctionParts, 'ask' | 'note'>, input: JsonObject, branch: string, changes: readonly Change[]) {
  const folders = [...new Set(['', ...changes.flatMap(({ way }) => foldersOf(way))])]
  const { place, found } = await placeOf(parts, repoOf(input.repo), {
    fields: `ref(qualifiedName: $ref) { target { oid ... on Commit { tree { oid } } } } ${folders.map((_, at) => `f${at}: object(expression: $f${at}) { ... on Tree { entries { name type mode oid } } }`).join(' ')}`,
    takes: `$ref: String!, ${folders.map((_, at) => `$f${at}: String!`).join(', ')}`,
    values: { ref: `refs/heads/${branch}`, ...Object.fromEntries(folders.map((folder, at) => [`f${at}`, `refs/heads/${branch}:${folder}`])) },
  })
  const there = new Map<string, There>()
  for (const [at, folder] of folders.entries()) for (const one of list<JsonObject>(isObject(found[`f${at}`]) ? (found[`f${at}`] as JsonObject).entries : undefined)) there.set(folder === '' ? String(one.name) : `${folder}/${String(one.name)}`, one as unknown as There)
  return { place, there, head: isObject(found.ref) ? (found.ref.target as { oid: string; tree: { oid: string } }) : null }
}
/** What stands in the way of this commit, before anything is made. */
function checked(changes: readonly Change[], there: ReadonlyMap<string, There>, branch: string): void {
  for (const { way, bytes } of changes) {
    for (const folder of foldersOf(way)) {
      const one = there.get(folder)
      if (one && one.type !== 'tree') throw new BadInput(`"${folder}" is ${one.type === 'commit' ? 'another repository' : one.mode === LINK ? 'a link' : 'a file'} in "${branch}", and not a folder, so there can be no "${way}".`)
    }
    const one = there.get(way)
    if (one?.type === 'tree') throw new BadInput(`"${way}" is a folder in "${branch}", and not a file.`)
    if (one?.type === 'commit') throw new BadInput(`"${way}" is another repository in "${branch}", and not a file.`)
    if (one?.mode === LINK && bytes !== null) throw new BadInput(`"${way}" is a link to another file in "${branch}", and not a file.`)
    if (!one && bytes === null) throw new BadInput(`There is no file "${way}" in "${branch}".`)
  }
}

const GIT = `${REPO_PATH}/git`
const makeCommit: AppFunction = async ({ input, ask, settings, note, file, known, writeDown }) => {
  const branch = ownBranch(settings, input.branch)
  if (!isText(input.message)) throw new BadInput('"message" is empty: say in a few words what was changed.')
  for (const one of list<JsonObject>(input.files)) ownFile(settings, wayTo(one.path).way)
  const changes = await changesIn(input, file)
  for (const { way, bytes, text } of changes) if (bytes) noSecretIn(way, bytes, text)

  const { place, there, head } = await branchNow({ ask, note }, input, branch, changes)
  notMain(settings, branch, place.main)
  canBeChanged(place)
  if (!head) throw new BadInput(`"${nameOf(place.repo)}" has no branch "${branch}". Make it first.`)
  stillAt(branch, inAnswer(head.oid, 'the last commit of the branch'), input.lastCommit)
  checked(changes, there, branch)
  const names = await Promise.all(changes.map(async ({ bytes }) => (bytes ? await gitName(bytes) : null)))
  if (changes.every(({ way }, at) => names[at] === (there.get(way)?.oid ?? null))) throw new BadInput(`All of these files stand in "${branch}" like this already, so there is nothing to write.`)

  let inTree = 0
  const isInTree = changes.map(({ text }) => text !== null && text.length <= MOST_IN_A_TEXT && (inTree += text.length) <= MOST_IN_THE_TREE)
  const alone = changes.flatMap(({ bytes }, at) => (bytes && !isInTree[at] && names[at] !== there.get(changes[at]!.way)?.oid ? [{ bytes, name: names[at]! }] : []))
  // whoever goes on after a pause does not send again what is there: their names say which ones these are
  let sent = typeof known?.sent === 'number' && known.of === alone.length ? known.sent : 0
  for (const { bytes } of alone.slice(sent)) {
    await ask({ method: 'POST', path: `${GIT}/blobs`, body: { content: '${input.content}', encoding: 'base64' } }, { ...place.repo, content: base64Of(bytes) }, { prepares: true, mayRepeat: true })
    if (++sent % NOTED_EACH === 0) await writeDown({ sent, of: alone.length })
  }
  const tree = changes.map(({ way, text }, at) => ({
    path: way, type: 'blob', mode: there.get(way)?.mode === PROGRAM ? '100755' : there.get(way)?.mode === LINK ? '120000' : '100644', ...(names[at] !== null && isInTree[at] ? { content: text } : { sha: names[at]! }),
  }))
  const made = await ask({ method: 'POST', path: `${GIT}/trees`, body: { base_tree: '${input.base}', tree: '${input.tree}' } }, { ...place.repo, base: inAnswer(head.tree.oid, 'the files of the last commit'), tree }, { prepares: true, mayRepeat: true })
  const { value } = await ask({ method: 'POST', path: `${GIT}/commits`, body: { message: '${input.message}', tree: '${input.tree}', parents: ['${input.before}'] } }, { ...place.repo, message: input.message, tree: inAnswer((made.value as JsonObject).sha, 'the number of the files'), before: head.oid }, { prepares: true, mayRepeat: true })
  const { sha, html_url: link } = value as { sha: string; html_url: string }
  const commit = inAnswer(sha, 'the number of the commit')
  const answer = { repo: nameOf(place.repo), branch, commit, before: head.oid, files: changes.length, link }
  await writeDown({ commit, before: head.oid, link })
  await ask({ method: 'PATCH', path: `${GIT}/refs/heads/{branch}`, body: { sha: '${input.commit}', force: false } }, { ...place.repo, branch, commit })
  return answer
}
/** The commit is ours, and only the branch says whether it has got there: it stands on it, or somebody has gone on from it. */
const madeCommit: AppFunction = async ({ input, ask, known, settings }) => {
  if (!isText(known?.commit)) return { found: [] }
  const branch = ownBranch(settings, input.branch)
  const { place } = await placeOf({ ask }, repoOf(input.repo))
  const { status, value } = await ask({ method: 'GET', path: `${REPO_PATH}/compare/{between}`, query: { per_page: 1 } }, { ...place.repo, between: `${known.commit}...${branch}` }, { takes: [404] })
  const isThere = status !== 404 && ['ahead', 'identical'].includes(String((value as JsonObject).status))
  return { found: isThere ? [{ repo: nameOf(place.repo), branch, commit: known.commit, before: known.before!, files: list(input.files).length, link: known.link! }] : [] }
}


export const COMMITS: Readonly<Record<string, AppFunction>> = { 'make-commit': makeCommit, 'made-commit': madeCommit }
