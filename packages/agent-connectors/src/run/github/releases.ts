/**
 * Releases: a version with its text and its files (https://docs.github.com/en/rest/releases).
 *
 * An agent makes a draft, which only those see who may write there. To publish it is an action of its own, and a person says yes to exactly what stands in
 * it. After that the text and the files are not ours any more: others have read them, or run them.
 *
 * GitHub makes the tag when the release is published, at the commit that the draft names. So the draft names a commit, and not a branch that moves on.
 */
import { BadInput, ChangedThere, KeptClosed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { inAnswer, isSameText, isText, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import type { Show } from '../shown.ts'
import { type Asks, isSamePerson, list, loginOf, nameOf, PAGE, pagesOf, type Repo, REPO_PATH, repoOf, textOf, titleOf } from './common.ts'
import { fits, MOST_OF_A_FILE, sizeOf } from '../files.ts'
import { newBytes, plainText } from './files.ts'
import { isBranchName, noSecretIn } from './guard.ts'
import { canBeChanged, COMMIT_BEHIND, commitBehind, placeOf } from './place.ts'
import { ownServer } from './server.ts'
import { fromStore } from './stores.ts'

export const RELEASES = `${REPO_PATH}/releases`
const RELEASE = `${RELEASES}/{release}`
const FILE = `${RELEASES}/assets/{file}`

export function idIn(input: JsonObject, field: string, what: string): string {
  const value = input[field]
  if (!isText(value) || !/^[1-9]\d{0,18}$/.test(value)) throw new BadInput(`"${field}" has to be the number of ${what}, as another action gives it.`)
  return value
}
const releaseIn = (input: JsonObject) => ({ ...repoOf(input.repo), release: idIn(input, 'release', 'a release') })
/** Git takes the same names for a tag as for a branch. */
function tagIn(value: Json | undefined, field = 'tag'): string {
  if (!isText(value) || !isBranchName(value)) throw new BadInput(`"${field}" has to be the name of a tag, such as "v1.2.0", without "refs/tags/" in front of it.`)
  return value
}
const filesOf = (one: JsonObject): JsonObject[] => list<JsonObject>(one.assets)
const nameThat = (file: JsonObject): string => inAnswer(file.name, 'the name of a file') as string
/** Without it, nobody can say what is released. */
const tagOf = (one: JsonObject): string => inAnswer(one.tag_name, 'the tag of the release') as string
/** "starter": an upload that broke off. */
const isThere = ({ state }: JsonObject): boolean => state === undefined || state === 'uploaded'
const fileFrom = (one: JsonObject): JsonObject => ({ file: textOrNull(one.id), name: one.name!, title: isText(one.label) ? one.label : null, bytes: one.size!, type: one.content_type ?? null, downloads: one.download_count ?? 0 })
export const releaseFrom = (one: JsonObject): JsonObject => ({
  release: textOrNull(one.id), tag: one.tag_name!, title: isText(one.name) ? one.name : null, isDraft: one.draft === true, isPreview: one.prerelease === true, from: one.target_commitish ?? null, by: loginOf(one.author), publishedAt: one.published_at ?? null, files: filesOf(one).filter(isThere).length, link: one.html_url!,
})

// ── Reading ──────────────────────────────────────────────────────────────────

const listReleases: AppFunction = async ({ input, ask, limit }) => {
  const words = isText(input.words) ? input.words.toLowerCase().split(/\s+/).filter((one) => one !== '') : []
  const isWanted = ({ draft, tag_name: tag, name }: JsonObject) => (input.state === undefined || (draft === true) === (input.state === 'draft')) && words.every((word) => `${String(tag ?? '')} ${String(name ?? '')}`.toLowerCase().includes(word))
  const all = await pagesOf((page) => ask({ method: 'GET', path: RELEASES, query: { per_page: PAGE, page } }, { ...repoOf(input.repo) }), { most: limit + 1, isWanted })
  return { releases: all.slice(0, limit + 1).map(releaseFrom) }
}
const releaseAt = async ({ ask }: Asks, input: JsonObject): Promise<JsonObject> => (await ask({ method: 'GET', path: RELEASE }, releaseIn(input))).value as JsonObject
const readRelease: AppFunction = async ({ input, ask }) => {
  const one = await releaseAt({ ask }, input)
  return { ...releaseFrom(one), text: String(one.body ?? ''), files: filesOf(one).filter(isThere).map(fileFrom), changedAt: one.updated_at ?? null }
}
const readReleaseFile: AppFunction = async ({ input, ask, keep }) => {
  const values = { ...repoOf(input.repo), file: idIn(input, 'file', 'a file of a release') }
  const one = (await ask({ method: 'GET', path: FILE }, values)).value as JsonObject
  if (!isThere(one)) throw new BadInput('The upload of this file has broken off, so there is nothing in it.')
  fits(Number(one.size), 'The file', ' Its link is in "read-release".')
  const about = { name: nameThat(one), type: isText(one.content_type) ? one.content_type : null }
  // "The API will either redirect the client to the location, or stream it directly if possible"
  const answer = await ask({ method: 'GET', path: FILE, headers: { Accept: 'application/octet-stream' } }, values, { takes: [302], asFile: MOST_OF_A_FILE, goesOn: () => about })
  const came = answer.file ?? (await fromStore({ ask }, answer, about))
  return { file: values.file, name: one.name!, bytes: sizeOf(came), content: keep(came) }
}
/** GitHub writes them from the pull requests that were merged since the release before, and keeps nothing of it. */
const writeNotes: AppFunction = async ({ input, ask }) => {
  const [tag, since] = [tagIn(input.tag), input.since === undefined ? null : tagIn(input.since, 'since')]
  const { value } = await ask({ method: 'POST', path: `${RELEASES}/generate-notes`, body: { tag_name: '${input.tag}', ...(isText(input.from) && { target_commitish: '${input.from}' }), ...(since !== null && { previous_tag_name: '${input.since}' }) } }, { ...repoOf(input.repo), tag, from: input.from ?? null, since }, { mayRepeat: true })
  const { name, body } = value as JsonObject
  return { title: name!, text: body! }
}

// ── A draft ──────────────────────────────────────────────────────────────────

/** The drafts are at the beginning of the list, and there are never many. */
const MOST_LOOKED_AT = 5 * PAGE
const draftsFor = async ({ ask }: Asks, repo: Repo, tag: string): Promise<JsonObject[]> =>
  (await pagesOf((page) => ask({ method: 'GET', path: RELEASES, query: { per_page: PAGE, page } }, { ...repo }, { mayRepeat: true }), { most: MOST_LOOKED_AT })).filter((one) => one.draft === true && one.tag_name === tag)
interface Target { repo: Repo; me: string | null; commit: string }
/** At which commit the tag of this release stands, or will stand. */
async function targetOf({ ask, note }: Asks & Partial<Pick<FunctionParts, 'note'>>, named: Repo, tag: string, from: Json | undefined): Promise<Target> {
  const { place, found } = await placeOf({ ask, note }, named, {
    fields: `tag: object(expression: $tag) { ${COMMIT_BEHIND} } branch: ref(qualifiedName: $branch) { name } from: object(expression: $from) { ${COMMIT_BEHIND} }`,
    takes: '$tag: String!, $branch: String!, $from: String!', values: { tag: `refs/tags/${tag}`, branch: `refs/heads/${tag}`, from: isText(from) ? from : 'HEAD' },
  })
  canBeChanged(place)
  const name = nameOf(place.repo)
  // whoever says this name afterwards would get the one or the other
  if (isObject(found.branch)) throw new KeptClosed(`"${name}" has a branch "${tag}". A tag with the same name would stand in its place wherever somebody names it. Take another one.`)
  const [there, wanted] = [commitBehind(found.tag), commitBehind(found.from)]
  if (wanted === null) throw new BadInput(place.main === null ? `${name} is empty, so there is nothing that could be released.` : `${name} has no branch, tag or commit "${isText(from) ? from : place.main}".`)
  if (there !== null && isText(from) && there !== wanted) throw new BadInput(`"${name}" has the tag "${tag}" already, and it stands at another commit: ${there}. Leave "from" out to release that one, or take another tag.`)
  return { repo: place.repo, me: place.me, commit: there ?? wanted }
}
const madeFrom = (repo: Repo, one: JsonObject): JsonObject => ({ repo: nameOf(repo), release: textOrNull(one.id), tag: one.tag_name!, commit: one.target_commitish!, link: one.html_url! })

const makeRelease: AppFunction = async ({ input, ask, note, writeDown }) => {
  const [tag, title, text] = [tagIn(input.tag), titleOf(input.title), isText(input.text) ? textOf(input.text) : '']
  const { repo, commit } = await targetOf({ ask, note }, repoOf(input.repo), tag, input.from)
  const [draft] = await draftsFor({ ask }, repo, tag)
  if (draft) throw new BadInput(`There is a draft for "${tag}" already: release ${inAnswer(draft.id, 'the number of the draft')}. Change that one.`)
  const { status, value: published } = await ask({ method: 'GET', path: `${RELEASES}/tags/{tag}` }, { ...repo, tag }, { takes: [404] })
  if (status !== 404) throw new BadInput(`"${tag}" is published already: release ${inAnswer((published as JsonObject).id, 'the number of the release')}. Take another tag.`)
  await writeDown({ commit })
  const { value } = await ask({ method: 'POST', path: RELEASES, body: '${input.body}' }, { ...repo, body: { tag_name: tag, target_commitish: commit, name: title, body: text, draft: true, prerelease: input.isPreview === true } })
  return madeFrom(repo, value as JsonObject)
}
/** Nobody could make two drafts for one tag with this action, so a draft of ours for this tag is the one. */
const madeRelease: AppFunction = async ({ input, ask, known }) => {
  if (!isText(known?.commit)) return { found: [] }
  const { place: { repo, me } } = await placeOf({ ask }, repoOf(input.repo))
  const all = await draftsFor({ ask }, repo, tagIn(input.tag))
  return { found: all.filter((one) => isSamePerson(loginOf(one.author), me) && one.name === titleOf(input.title) && one.target_commitish === known.commit).map((one) => madeFrom(repo, one)) }
}

/** What is published belongs to everybody who has seen it, so nothing here changes it in silence. */
async function draftAt({ ask }: Asks, input: JsonObject): Promise<JsonObject> {
  const one = await releaseAt({ ask }, input)
  if (inAnswer(one.draft, 'whether it is a draft') !== true) throw new KeptClosed(`"${tagOf(one)}" is published, and others may have read or installed it already. An agent changes only a draft. A person can change this one at GitHub, or there is a new release.`)
  return one
}
const CHANGING = ['title', 'text', 'tag', 'from', 'isPreview']
const wantedFor = (input: JsonObject): JsonObject => ({
  ...(input.title !== undefined && { name: titleOf(input.title) }), ...(typeof input.text === 'string' && { body: textOf(input.text) }), ...(input.tag !== undefined && { tag_name: tagIn(input.tag) }), ...(typeof input.isPreview === 'boolean' && { prerelease: input.isPreview }),
})
const changeRelease: AppFunction = async ({ input, run, ask, note }) => {
  if (!CHANGING.some((name) => input[name] !== undefined && input[name] !== null)) throw new BadInput('Say what to change: nothing here does.')
  const wanted = wantedFor(input)
  const before = await draftAt({ ask }, input)
  if (isText(run.version) && before.updated_at !== run.version) throw new ChangedThere('Somebody has changed this draft since it was read. Read it again.')
  if (input.tag !== undefined || input.from !== undefined) {
    const tag = isText(input.tag) ? input.tag : tagOf(before)
    const { repo, commit } = await targetOf({ ask, note }, repoOf(input.repo), tag, input.from ?? before.target_commitish)
    const other = tag === before.tag_name ? undefined : (await draftsFor({ ask }, repo, tag))[0]
    if (other) throw new BadInput(`There is a draft for "${tag}" already: release ${inAnswer(other.id, 'the number of the draft')}.`)
    wanted.target_commitish = commit
  }
  // without "draft": if somebody has published it a moment ago, it stays published
  await ask({ method: 'PATCH', path: RELEASE, body: '${input.body}' }, { ...releaseIn(input), body: wanted })
  return {}
}
const changedRelease: AppFunction = async ({ input, ask }) => {
  const one = await releaseAt({ ask }, input)
  const isSo = Object.entries(wantedFor(input)).every(([field, value]) => (field === 'body' ? isSameText('text', String(value), one.body) : one[field] === value))
  if (!isSo || input.from === undefined) return { found: isSo ? [{}] : [] }
  const { commit } = await targetOf({ ask }, repoOf(input.repo), tagOf(one), input.from)
  return { found: one.target_commitish === commit ? [{}] : [] }
}
const deleteDraft: AppFunction = async ({ input, ask }) => {
  const one = await draftAt({ ask }, input)
  const { place } = await placeOf({ ask }, repoOf(input.repo))
  if (!isSamePerson(loginOf(one.author), place.me)) throw new KeptClosed(`"${loginOf(one.author) ?? 'Somebody else'}" has made this draft, and not the account of this connection. An agent deletes only its own ones.`)
  await ask({ method: 'DELETE', path: RELEASE }, releaseIn(input))
  return {}
}
const goneRelease: AppFunction = async ({ input, ask }) => ({ found: (await ask({ method: 'GET', path: RELEASE }, releaseIn(input), { takes: [404] })).status === 404 ? [{}] : [] })

// ── Its files ────────────────────────────────────────────────────────────────

/** "GitHub renames asset filenames that have special characters, non-alphanumeric characters, and leading or trailing periods." */
const nameThere = (name: string): string => name.normalize('NFKD').replaceAll(/\p{M}/gu, '').replaceAll(/[^\w.@+-]+/g, '.').replaceAll(/\.{2,}/g, '.').replaceAll(/^\.+|\.+$/g, '').toLowerCase()
const isNamed = (name: string) => (one: JsonObject): boolean => isText(one.name) && nameThere(one.name) === nameThere(name)
async function digestOf(bytes: Uint8Array): Promise<string> {
  const sum = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return `sha256:${[...new Uint8Array(sum)].map((one) => one.toString(16).padStart(2, '0')).join('')}`
}
function newFile({ input, file }: Pick<FunctionParts, 'input' | 'file'>): { name: string; type: string } {
  const from = input.file === undefined ? null : file(input.file)
  const name = isText(input.name) ? input.name.trim() : (from?.name ?? '')
  if (nameThere(name) === '' || name.length > 200 || /[/\\\p{Cc}]/u.test(name)) throw new BadInput('"name" has to be the name of a file, such as "shop-1.2.0.zip", with at most 200 characters.')
  return { name, type: from?.type ?? 'text/plain; charset=utf-8' }
}
const addFile: AppFunction = async (parts) => {
  const { input, ask, note } = parts
  const { name, type } = newFile(parts)
  const data = await newBytes(parts, MOST_OF_A_FILE)
  if (data.length === 0) throw new BadInput(`"${name}" is empty, and GitHub takes no file without anything in it.`)
  noSecretIn(name, data, plainText(data))
  const one = await draftAt({ ask }, input)
  const there = filesOf(one).find(isNamed(name))
  if (there && isThere(there)) throw new BadInput(`This release has a file "${nameThat(there)}" already: ${inAnswer(there.id, 'the number of the file')}. Delete that one first, or give this one another name.`)
  // "This may leave an empty asset with a state of starter. It can be safely deleted."
  if (there) await ask({ method: 'DELETE', path: FILE }, { ...repoOf(input.repo), file: inAnswer(textOrNull(there.id), 'the number of the file') }, { prepares: true, mayRepeat: true, takes: [404] })
  const { value } = await ask({ at: 'uploads', method: 'POST', path: `${RELEASE}/assets`, query: { name: '${input.called}', ...(isText(input.title) && { label: '${input.title}' }) } }, { ...releaseIn(input), called: name, title: input.title ?? null }, { bytes: { data, type } })
  const made = value as JsonObject
  if (isText(made.name) && made.name !== name) note(`GitHub has called the file "${made.name}".`)
  return addedFrom(made)
}
const addedFrom = (one: JsonObject): JsonObject => ({ file: textOrNull(one.id), name: one.name!, bytes: one.size! })
const addedFile: AppFunction = async (parts) => {
  const { input, ask } = parts
  const { name } = newFile(parts)
  const [data, { place }] = [await newBytes(parts, MOST_OF_A_FILE), await placeOf({ ask }, repoOf(input.repo))]
  const digest = await digestOf(data)
  // an older GitHub gives no digest
  const isOurs = (one: JsonObject) => isThere(one) && isNamed(name)(one) && one.size === data.length && (!isText(one.digest) || one.digest === digest) && isSamePerson(loginOf(one.uploader), place.me)
  return { found: filesOf(await releaseAt({ ask }, input)).filter(isOurs).map(addedFrom) }
}
const deleteFile: AppFunction = async ({ input, ask }) => {
  const [one, file] = [await draftAt({ ask }, input), idIn(input, 'file', 'a file of a release')]
  if (!filesOf(one).some(({ id }) => String(id) === file)) throw new BadInput(`This release has no file ${file}.`)
  await ask({ method: 'DELETE', path: FILE }, { ...repoOf(input.repo), file })
  return {}
}
const goneFile: AppFunction = async ({ input, ask }) => {
  const [one, file] = [await releaseAt({ ask }, input), idIn(input, 'file', 'a file of a release')]
  return { found: filesOf(one).some(({ id }) => String(id) === file) ? [] : [{}] }
}

// ── Publishing ───────────────────────────────────────────────────────────────

/** What a person says yes to: the text, each file with its sum, the tag and the commit, and who can see it then. It is made again before it goes out. */
const whatIsPublished: Show = async ({ input, ask, settings }) => {
  const one = await draftAt({ ask }, input)
  const named = repoOf(input.repo)
  const { value } = await ask({ method: 'GET', path: REPO_PATH }, { ...named })
  const { full_name: called, private: isPrivate } = value as JsonObject
  const name = isText(called) ? called : nameOf(named)
  const [tag, files] = [tagOf(one), filesOf(one)]
  const open = files.filter((file) => !isThere(file)).map((file) => `"${nameThat(file)}"`)
  if (open.length > 0) throw new BadInput(`The upload of ${open.join(', ')} has broken off. Delete it, or add it again.`)
  const { commit } = await targetOf({ ask }, named, tag, one.target_commitish)
  return {
    parts: [
      { to: name, title: isText(one.name) ? one.name : tag, text: String(one.body ?? '') },
      ...files.map((file) => ({ title: nameThat(file), text: `${inAnswer(file.size, 'the size of a file')} bytes${isText(file.digest) ? `, ${file.digest}` : ''}`, raw: { file: inAnswer(textOrNull(file.id), 'the number of a file') } })),
    ],
    facts: [{ kind: 'makes', value: `Tag ${tag}` }, { kind: 'belongs_to', value: commit }, { kind: 'seen_by', value: isPrivate === true ? name : (ownServer(settings) ?? 'github.com') }],
  }
}
const publishedFrom = (repo: Json | undefined, one: JsonObject): JsonObject => ({ repo: nameOf(repoOf(repo)), release: textOrNull(one.id), tag: one.tag_name!, publishedAt: one.published_at ?? null, link: one.html_url! })
const publish: AppFunction = async ({ input, ask }) => {
  const one = await draftAt({ ask }, input)
  if (one.prerelease === true && input.isLatest === true) throw new BadInput('A preview is never the latest release. Change the draft first, or leave "isLatest" out.')
  const { value } = await ask({ method: 'PATCH', path: RELEASE, body: { draft: false, ...(typeof input.isLatest === 'boolean' && { make_latest: '${input.latest}' }) } }, { ...releaseIn(input), latest: String(input.isLatest) })
  return publishedFrom(input.repo, value as JsonObject)
}
const isPublished: AppFunction = async ({ input, ask }) => {
  const one = await releaseAt({ ask }, input)
  return { found: one.draft === true ? [] : [publishedFrom(input.repo, one)] }
}

export const RELEASE_SHOWS: Readonly<Record<string, Show>> = { 'what-is-published': whatIsPublished }
export const RELEASE_ACTIONS: Readonly<Record<string, AppFunction>> = {
  'list-releases': listReleases, 'read-release': readRelease, 'read-release-file': readReleaseFile, 'write-notes': writeNotes, 'make-release': makeRelease, 'made-release': madeRelease, 'change-release': changeRelease, 'changed-release': changedRelease,
  'delete-draft': deleteDraft, 'gone-release': goneRelease, 'add-release-file': addFile, 'added-release-file': addedFile, 'delete-release-file': deleteFile, 'gone-release-file': goneFile, publish, 'is-published': isPublished,
}
