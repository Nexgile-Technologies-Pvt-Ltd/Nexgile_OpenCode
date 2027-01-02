/**
 * More of Outlook (ACT-3, #2137): a mail that goes on to somebody, an answer to all, copies, the bin, folders, files into the case, and what is new in
 * a folder since the last look. https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview
 *
 * Deleting is moving to the folder "Deleted Items" here, by its name and not with DELETE, so that everything says where it was and can go back.
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { addressesIn, type Asks, each, got, instant, jsonIn, sent, textsIn, timeIn } from '../asking.ts'
import { asAsked, inAnswer, isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { filesAt } from '../mail-files.ts'
import type { Show } from '../shown.ts'
import { wholeText } from '../texts/mail.ts'
import { boxOf, listed, quoted, timeOf } from './common.ts'
import { attachedTo, type Box, contentOf, type Folder, folderNamed, foldersOf, type Mail, mailsOf, MB, MOST_PAGE, moveMail, OF_OUTLOOK, sameName, sendMail, SHOWN, shown, type Somebody } from './mail.ts'

const BIN = 'deleteditems'

// ── Going on ──────────────────────────────────────────────────────────────────────────

const MOST_TEXT = 100_000
/** The old mail goes out too, so whoever says yes reads it as well. */
const shownGoingOn: Show = async (parts) => {
  const { input } = parts
  const box = boxOf(input)
  const mail = jsonIn(await parts.ask({ method: 'GET', path: `${box.path}/messages/{mail}`, query: { $select: `${SHOWN},body` } }, { ...box.values, mail: input.mail! }, { asFile: MOST_PAGE })) as unknown as Mail
  const { written, all } = await contentOf(parts, box, mail, await attachedTo(parts, box, mail))
  const to = [...addressesIn(input.to), ...addressesIn(input.cc), ...addressesIn(input.bcc)]
  const from = mail.from?.emailAddress?.address ?? ''
  const names = filesAt(all).map(({ name }) => name)
  return {
    parts: [{ to: to.join(', '), title: mail.subject ?? '', text: String(input.text ?? ''), ...(textsIn(input.files).length > 0 && { files: textsIn(input.files) }) }, { title: `${from}, ${timeOf(mail.receivedDateTime)}`, text: wholeText(written).text.slice(0, MOST_TEXT).toWellFormed() }],
    people: to.length, ...(names.length > 0 && { facts: [{ kind: 'with_files' as const, value: names.join(', ') }] }),
  }
}

/** Everybody whom the mail names, without the mailbox that answers. */
async function allOf(parts: Asks, box: Box, input: JsonObject): Promise<string[]> {
  const { from, replyTo, toRecipients, ccRecipients } = (await got(parts, `${box.path}/messages/{mail}`, { values: { ...box.values, mail: input.mail! }, query: { $select: 'id,from,replyTo,toRecipients,ccRecipients' } })) as unknown as Mail & { replyTo?: Somebody[] }
  const own = isText(input.mailbox) ? [input.mailbox] : await ownAddresses(parts)
  const answers = mailsOf(replyTo).length > 0 ? replyTo : from === undefined ? [] : [from]
  const names = new Map([...mailsOf(answers), ...mailsOf(toRecipients), ...mailsOf(ccRecipients)].map((one) => [one.toLowerCase(), one]))
  for (const one of own) names.delete(one.toLowerCase())
  return [...names.values()]
}
async function ownAddresses(parts: Asks): Promise<string[]> {
  const { mail, userPrincipalName, proxyAddresses } = await got(parts, '/me', { query: { $select: 'mail,userPrincipalName,proxyAddresses' } }) as JsonObject
  return [mail, userPrincipalName, ...textsIn(proxyAddresses).map((one) => one.replace(/^smtp:/i, ''))].filter(isText)
}
/** To whom it goes stands in the input, so that the limits of the area and whoever says yes see each address. Here nobody is forgotten. */
const answerAll: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) {
    const there = new Set([...addressesIn(input.to), ...addressesIn(input.cc)].map((one) => one.toLowerCase()))
    const missing = (await allOf(parts, boxOf(input), input)).filter((one) => !there.has(one.toLowerCase()))
    if (missing.length > 0) throw new BadInput(`This mail names these too: ${missing.join(', ')}. Say them in "to" or "cc". To answer only some, there is "answer-mail".`)
  }
  return sendMail('createReplyAll')(parts)
}

// ── Copies and the bin ────────────────────────────────────────────────────────────────

const FACTS = 'id,parentFolderId,internetMessageId'
type Known = Mail & { internetMessageId?: string }
/** The same mail in this folder: every copy has the number that the mail had on its way. */
async function sameIn(parts: Asks, box: Box, folder: string, number: string): Promise<string[]> {
  const { all } = await listed<Mail>(parts, `${box.path}/mailFolders/{folder}/messages`, 1_000, { values: { ...box.values, folder }, query: { $select: 'id', $filter: `internetMessageId eq ${quoted(number)}` } })
  return all.map(({ id }) => id)
}
const copyMail: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = boxOf(input)
  const values = { ...box.values, mail: input.mail! }
  const folder = isText(known?.folder) ? known.folder : await folderNamed(parts, box, String(input.folder))
  const { internetMessageId: number } = (await got(parts, `${box.path}/messages/{mail}`, { values, query: { $select: FACTS } })) as unknown as Known
  if (!isText(number)) throw new BadInput('This mail was never sent, so it is a draft. Drafts are not copied.')
  const there = await sameIn(parts, box, folder, number)
  const made = known === null ? undefined : there.find((id) => !textsIn(known.had).includes(id))
  if (made !== undefined) return { mail: made, folder }
  if (known === null) await writeDown({ folder, had: there })
  const { value } = await sent(parts, 'POST', `${box.path}/messages/{mail}/copy`, { values, body: { destinationId: folder } })
  const { id } = value as unknown as Mail
  if (!isText(id)) throw new TypeError('Graph did not say the number of the copy.')
  return { mail: id, folder }
}
const deleteMail: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) {
    const box = boxOf(input)
    const { parentFolderId } = (await got(parts, `${box.path}/messages/{mail}`, { values: { ...box.values, mail: input.mail! }, query: { $select: 'id,parentFolderId' } })) as unknown as Mail
    const { id } = (await got(parts, `${box.path}/mailFolders/{bin}`, { values: { ...box.values, bin: BIN }, query: { $select: 'id' } })) as unknown as Folder
    if (parentFolderId === id) throw new BadInput('This mail lies among the deleted ones already.')
  }
  return moveMail({ ...parts, input: { ...input, folder: BIN } })
}

// ── Folders ───────────────────────────────────────────────────────────────────────────

const LONGEST = 255
function nameIn(value: Json | undefined): string {
  const name = String(value).trim()
  if (name === '' || name.length > LONGEST) throw new BadInput(`A folder needs a name with at most ${LONGEST} signs.`)
  // it stands between the names of two folders here
  if (name.includes('/')) throw new BadInput('"/" cannot stand in the name of a folder. Say in "in" in which folder it goes.')
  return name
}
const folderAt = async (parts: Asks, box: Box, folder: string, takes: readonly number[] = []): Promise<Folder | null> => {
  const { status, value } = await parts.ask({ method: 'GET', path: `${box.path}/mailFolders/{folder}`, query: { $select: 'id,displayName,parentFolderId,childFolderCount,totalItemCount' } }, { ...box.values, folder }, { takes })
  return status === 404 ? null : asAsked(value as unknown as Folder, folder)
}
const shownFolder = ({ id, displayName, totalItemCount = 0 }: Folder): JsonObject => ({ folder: id, name: displayName, mails: totalItemCount })
const topOf = async (parts: Asks, box: Box): Promise<string> => (await folderAt(parts, box, 'msgfolderroot'))!.id
/** The folders right in this one. */
const within = async (parts: Asks, box: Box, folder: string): Promise<Folder[]> =>
  (await listed<Folder>(parts, `${box.path}/mailFolders/{folder}/childFolders`, 1_000, { values: { ...box.values, folder }, query: { $select: 'id,displayName,parentFolderId,childFolderCount,totalItemCount' } })).all
/** Refused by Outlook as well, with the same words: https://learn.microsoft.com/en-us/graph/errors */
const taken = (name: string): BadInput => new BadInput(`There is a folder "${name}" in this place already.`)
/** Not every mailbox has them: https://learn.microsoft.com/en-us/graph/api/resources/mailfolder */
const MORE_OF_OUTLOOK = ['conversationhistory', 'clutter', 'scheduled', 'syncissues']
/** The folders of Outlook itself stay where they are, and with the name that they have. */
async function isOwn(parts: Asks, box: Box, folder: Folder): Promise<void> {
  // one mailbox answers four questions at once: https://learn.microsoft.com/en-us/graph/throttling-limits#limits-per-mailbox
  const names = await each([...OF_OUTLOOK, ...MORE_OF_OUTLOOK], (name) => folderAt(parts, box, name, [404]), 4)
  if (names.some((one) => one?.id === folder.id)) throw new BadInput(`"${folder.displayName}" is a folder of Outlook itself. It stays as it is.`)
}
async function ownFolder(parts: FunctionParts, box: Box): Promise<Folder> {
  const folder = (await folderAt(parts, box, await folderNamed(parts, box, String(parts.input.folder))))!
  await isOwn(parts, box, folder)
  return folder
}

const makeFolder: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = boxOf(input)
  const name = nameIn(input.name)
  const parent = isText(known?.parent) ? known.parent : isText(input.in) ? (await folderAt(parts, box, await folderNamed(parts, box, input.in)))!.id : await topOf(parts, box)
  const there = (await within(parts, box, parent)).find((one) => sameName(one.displayName, name))
  if (there !== undefined) {
    if (known === null) throw taken(name)
    return shownFolder(there)
  }
  if (known === null) await writeDown({ parent })
  // A name is there only once in a folder, so nothing makes it twice. In one try it is asked for once: the second one would hear that the name is taken
  const { value } = await sent(parts, 'POST', `${box.path}/mailFolders/{parent}/childFolders`, { values: { ...box.values, parent }, body: { displayName: name } })
  return shownFolder(value as unknown as Folder)
}
/** Taking it back is the same with the name of before. */
const renameFolder: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = boxOf(input)
  const name = nameIn(input.name ?? input.before)
  const folder = known === null ? await ownFolder(parts, box) : (await folderAt(parts, box, String(known.folder)))!
  const before = isText(known?.before) ? known.before : folder.displayName
  if (folder.displayName === name) {
    if (known === null) parts.note('It had this name already, so nothing was changed.')
    return { ...shownFolder(folder), before }
  }
  if ((await within(parts, box, inAnswer(folder.parentFolderId, 'the folder above it'))).some((one) => one.id !== folder.id && sameName(one.displayName, name))) throw taken(name)
  if (known === null) await writeDown({ folder: folder.id, before })
  const { value } = await sent(parts, 'PATCH', `${box.path}/mailFolders/{folder}`, { values: { ...box.values, folder: folder.id }, body: { displayName: name }, how: { mayRepeat: true } })
  return { ...shownFolder({ ...folder, ...(value as unknown as Folder) }), before }
}
/** With everything in it, to the deleted ones, or back from there. */
async function movedFolder(parts: FunctionParts, box: Box, folder: Folder, to: string): Promise<JsonObject> {
  const { known, writeDown } = parts
  const from = isText(known?.from) ? known.from : inAnswer(folder.parentFolderId, 'the folder above it')
  if (folder.parentFolderId !== to) {
    if ((await within(parts, box, to)).some((one) => sameName(one.displayName, folder.displayName))) throw new BadInput(`There is a folder "${folder.displayName}" where it would go. Rename this one first.`)
    if (known === null) await writeDown({ folder: folder.id, from })
    await sent(parts, 'POST', `${box.path}/mailFolders/{folder}/move`, { values: { ...box.values, folder: folder.id }, body: { destinationId: to } })
  }
  return { ...shownFolder(folder), from }
}
const binOf = async (parts: Asks, box: Box): Promise<string> => (await folderAt(parts, box, BIN))!.id
const deleteFolder: AppFunction = async (parts) => {
  const { known } = parts
  const box = boxOf(parts.input)
  const folder = known === null ? await ownFolder(parts, box) : (await folderAt(parts, box, String(known.folder)))!
  const bin = await binOf(parts, box)
  if (known === null && folder.parentFolderId === bin) throw new BadInput('This folder lies among the deleted ones already.')
  return movedFolder(parts, box, folder, bin)
}
const bringFolderBack: AppFunction = async (parts) => {
  const { input } = parts
  const box = boxOf(input)
  const [folder, to] = [await folderAt(parts, box, String(input.folder), [404]), await folderAt(parts, box, String(input.from), [404])]
  if (folder === null) throw new BadInput('Nobody finds this folder any more. Somebody has emptied the deleted ones.')
  if (to === null) throw new BadInput('The folder in which it was is not there any more.')
  return movedFolder(parts, box, folder, to.id)
}
const shownFolderThatGoes: Show = async (parts) => {
  const box = boxOf(parts.input)
  if (parts.known !== null) return { parts: [] }
  const all = await foldersOf(parts, box)
  const id = await folderNamed(parts, box, String(parts.input.folder))
  const folder = all.find((one) => one.id === id)
  // a name of Outlook itself, and the action says so
  if (!folder) return { parts: [{ title: id }] }
  const title = inAnswer(folder.path, 'the name of a folder')
  const below = all.filter(({ path }) => inAnswer(path, 'the name of a folder').startsWith(`${title}/`))
  return { parts: [{ title, ...(below.length > 0 && { text: below.map(({ path }) => path).join('\n') }) }], records: [folder, ...below].reduce((sum, { totalItemCount = 0 }) => sum + totalItemCount, 0) }
}

// ── Files into the case ───────────────────────────────────────────────────────────────

const MOST_FILES = 50
const MOST_BYTES = 100 * MB
/** Of several mails at once, such as all of a supplier. What does not fit any more is named, and the next call takes it. */
const saveFiles: AppFunction = async (parts) => {
  const { input } = parts
  const box = boxOf(input)
  const endings = textsIn(input.endings).map((one) => one.trim().toLowerCase().replace(/^\*?\./, ''))
  const files: Json[] = []
  const left: string[] = []
  let size = 0
  for (const id of new Set(textsIn(input.mails))) {
    const mail = jsonIn(await parts.ask({ method: 'GET', path: `${box.path}/messages/{mail}`, query: { $select: `${SHOWN},body` } }, { ...box.values, mail: id }, { asFile: MOST_PAGE })) as unknown as Mail
    const { all } = await contentOf(parts, box, mail, await attachedTo(parts, box, mail))
    for (const { bytes, ...about } of filesAt(all)) {
      if (endings.length > 0 && !endings.some((ending) => about.name.toLowerCase().endsWith(`.${ending}`))) continue
      if (about.isLink) {
        parts.note(`"${about.name}" is a link to a file and no file, so it was not kept.`)
        continue
      }
      if (files.length === MOST_FILES || size + about.size > MOST_BYTES) {
        left.push(about.name)
        continue
      }
      const data = await bytes()
      size += data.length
      files.push({ file: parts.keep({ name: about.name, type: about.type, bytes: data }), name: about.name, type: about.type, size: data.length, mail: mail.id, from: mail.from?.emailAddress?.address ?? '', subject: mail.subject ?? '', at: timeOf(mail.receivedDateTime) })
    }
  }
  if (left.length > 0) parts.note(`${left.length} more ${left.length === 1 ? 'file was' : 'files were'} not kept, because one call takes at most ${MOST_FILES} files with ${MOST_BYTES / MB} MB: ${left.slice(0, 20).map((name) => `"${name}"`).join(', ')}.`)
  return { files }
}

// ── What is new since the last look ───────────────────────────────────────────────────

const DAY = 24 * 60 * 60_000
const USUAL_DAYS = 7
/** "The delta query returns only up to 5,000 messages": https://learn.microsoft.com/en-us/graph/delta-query-messages */
const [CHANGES, MOST_PAGES] = [200, 30]
/** So many mails fit into one answer to an agent. The mark leads to the others. */
const TOLD = 60
/** A header stands only once, so this has to name the numbers that stay as well. */
const pagesOf = (size: number): Record<string, string> => ({ Prefer: `IdType="ImmutableId", odata.maxpagesize=${size}` })
interface Changed extends Mail { '@removed'?: { reason?: string } }
interface Changes { value: Changed[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string }

/** `mark`: the time of the look, and the place in the list of changes that Outlook has given for it. With a second time there are more changes from the same look. */
const MARK = /^([\da-z]{6,12})(?:-([\da-z]{6,12}))?\.(\S+)$/
const mailChanges: AppFunction = async (parts) => {
  const { input, now } = parts
  const box = boxOf(input)
  const values = { ...box.values, folder: isText(input.folder) ? await folderNamed(parts, box, input.folder) : 'inbox' }
  const path = `${box.path}/mailFolders/{folder}/messages/delta`
  const told = isText(input.mark) ? MARK.exec(input.mark.trim()) : null
  if (isText(input.mark) && told === null) throw new BadInput('"mark" is what this action has given in the look before.')
  const page = async (query: Record<string, string>, more: JsonObject, size: number, next?: string) => {
    const { status, value } = await parts.ask({ method: 'GET', path: next === undefined ? path : '/', ...(next === undefined && { query }), headers: pagesOf(size) }, { ...values, ...more }, { takes: [410], ...(next !== undefined && { link: next }) })
    if (status === 410) throw new BadInput('This mark is too old, and Outlook does not know any more what has changed since. Begin anew without it.')
    const { value: its, '@odata.nextLink': rest, '@odata.deltaLink': end } = value as unknown as Changes
    if (!Array.isArray(its)) throw new TypeError('These are no mails.')
    const token = end === undefined ? null : new URL(end).searchParams.get('$deltatoken')
    if (token === null && rest === undefined) throw new TypeError('Outlook did not say where the changes end.')
    return { its, rest, token }
  }
  const at = now().getTime().toString(36)
  if (told === null) {
    const since = instant(isText(input.since) ? timeIn(input.since, 'since') : now().getTime() - USUAL_DAYS * DAY)
    let [next, mark]: [string | undefined, string | null] = [undefined, null]
    for (let count = 0; mark === null; count++) {
      if (count === MOST_PAGES) throw new BadInput(`This folder has more than ${(MOST_PAGES * CHANGES).toLocaleString('en')} mails since then. Say a later time in "since".`)
      const { rest, token }: { rest?: string; token: string | null } = await page({ $select: SHOWN, $filter: '${input.filter}' }, { filter: `receivedDateTime ge ${since}` }, CHANGES, next)
      next = rest
      mark = token === null ? null : `${at}.${token}`
    }
    parts.note(`This was the first look, so it tells only the "mark". The next one with it says what has changed among the mails since ${since}.`)
    return { mark, mails: [], more: false }
  }
  const [, before, begun, place] = told
  const { its, rest, token } = await page(begun === undefined ? { $deltatoken: '${input.token}' } : { $skiptoken: '${input.token}' }, { token: place! }, TOLD)
  const mails: JsonObject[] = []
  // the last word about a mail counts
  for (const one of new Map(its.map((each) => [each.id, each])).values()) {
    // for some changes only the number comes
    const mail = one['@removed'] !== undefined ? null : one.receivedDateTime !== undefined && one.toRecipients !== undefined ? one : await mailAt(parts, box, one.id)
    mails.push(mail === null ? { mail: one.id, what: 'gone', about: null } : { what: Date.parse(mail.receivedDateTime!) >= Number.parseInt(before!, 36) ? 'new' : 'changed', ...shown(mail) })
  }
  if (token !== null) return { mark: `${begun ?? at}.${token}`, mails, more: false }
  const further = new URL(rest!).searchParams.get('$skiptoken')
  if (further === null) throw new TypeError('Outlook did not say where the changes go on.')
  parts.note('More has changed. The next look with this "mark" tells it.')
  return { mark: `${before}-${begun ?? at}.${further}`, mails, more: true }
}
const mailAt = async (parts: Asks, box: Box, mail: string): Promise<Mail | null> => {
  const { status, value } = await parts.ask({ method: 'GET', path: `${box.path}/messages/{mail}`, query: { $select: SHOWN } }, { ...box.values, mail }, { takes: [404] })
  return status === 404 ? null : (value as unknown as Mail)
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'forward-mail': sendMail('createForward'), 'answer-all': answerAll, 'copy-mail': copyMail, 'delete-mail': deleteMail, 'make-mail-folder': makeFolder, 'rename-mail-folder': renameFolder, 'delete-mail-folder': deleteFolder, 'bring-back-mail-folder': bringFolderBack,
  'save-attachments': saveFiles, 'list-mail-changes': mailChanges,
}
export const SHOW: Readonly<Record<string, Show>> = { 'mail-that-goes-on': shownGoingOn, 'mail-folder-that-goes': shownFolderThatGoes }
