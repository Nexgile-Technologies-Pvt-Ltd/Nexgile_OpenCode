import { approve, contentText, entryDigest, keyOf, variantOfEntry, withKnown, type EntryContent, type MapEntry } from '@nexgile/agent-ontology/entry'
import { bytesOfDraft, readPackage, valueOfFile } from '@nexgile/agent-spec/files'
import { bodiesOf, partOfId } from '@nexgile/agent-spec/tables'
import { keySigner, type Signer } from '@nexgile/agent-spec/release'
import { PACKAGE_LIMITS, pathText, PersonSchema, sourcesOf } from '@nexgile/agent-spec/schema'
import { digestOf, pathOf, pathOfKey, signApproval, valueWith, withoutComments, writtenKeyOf } from '../../map/index.ts'
import type { Command, Result, Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { checkFiles, findingsOf, type Finding } from '../findings.ts'
import { entryIn, nameOf, readMapFolder, today, type MapFolder } from '../map-folder.ts'
import { readNamed } from '../named-file.ts'
import { difference } from '../text.ts'

const MOST_WORDS = 200
/** Its source and its content, as a person has to see them before they decide. */
function shownEntry(entry: MapEntry, text: string, place: string): string[] {
  const { content, inUse, proposals, open, outdated } = entry
  const says = ({ source: _, ...rest }: EntryContent): object => JSON.parse(contentText(rest as EntryContent)) as object
  const readable = (value: unknown): value is EntryContent['source'] & object => value !== undefined
  return [
    '',
    `${place}: ${keyOf(entry)}, ${content.title}`,
    ...(readable(content.source) ? sourcesOf({ source: content.source }) : []).flatMap(({ kind, ref, place: where, read_at, found_by, quote }) => [
      `  Source: ${kind} ${ref}${where ? `, ${where}` : ''}${read_at ? `, read ${read_at.slice(0, 10)}` : ''}${found_by ? `, found by ${found_by.method}${found_by.share === undefined ? '' : ` (${found_by.share} in a hundred values)`}` : ''}`,
      ...(quote ? quote.trimEnd().split('\n').map((line) => `    "${line}"`) : []),
    ]),
    ...(outdated ? [`  It is outdated: ${outdated.reason}`] : []),
    ...(open ?? []).map(({ risk, text: point }) => `  Open, ${risk} risk: ${point}`),
    ...(proposals ?? []).map((one) => `  The source says something else now: ${difference(says(content), says(withKnown(one.content, content)), MOST_WORDS) || 'only its words changed'}`),
    ...(inUse ? [`  Changed since ${inUse.approved.by} approved it on ${inUse.approved.at.slice(0, 10)}: ${difference(says(inUse.content), says(content), MOST_WORDS) || 'only its source'}`] : []),
    '',
    ...text.trimEnd().split(/\r?\n/).map((line) => `  ${line}`),
    '',
  ]
}

/** The file without the comments of the machine. */
const ownText = ({ files }: MapFolder, path: string): Uint8Array => new TextEncoder().encode(withoutComments(new TextDecoder().decode(files.get(path))))

/** Findings that say only that nobody has approved it. */
const NOT_APPROVED = new Set(['WRITE_NOT_APPROVED', 'READ_NOT_APPROVED'])
/** What only one variant says. Its name, for whom it holds and who approves it belong to the rule. */
const IN_A_VARIANT = /^table\.variants\.of\[\d+\]\.(?!(?:id|title|values|owner)\b)/
const isWithin = (of: string) => (place: string): boolean => place === of || place.startsWith(`${of}.`) || place.startsWith(`${of}[`)

/** The place of this variant in the file of its rule: `table.variants.of[0]`. */
const placeOfVariant = ({ files }: MapFolder, path: string, id: string): string => `table.variants.of[${[...bodiesOf((valueOfFile(path, files.get(path)!) ?? {}) as Record<string, unknown>).keys()].indexOf(partOfId(id)!.variant)}]`

/**
 * What the check of the package says against this entry. One with an error cannot be approved. What is wrong in a variant is no reason against its rule,
 * and what is wrong in the rule or in another variant is none against this one.
 */
function errorsOf({ kind, content: { id } }: MapEntry, folder: MapFolder, findings: readonly Finding[]): Finding[] {
  const { files, show } = folder
  const path = pathOf(kind, id)
  const isAbout = kind === 'variant' ? isWithin(placeOfVariant(folder, path, id)) : kind === 'rule' ? (place: string) => !IN_A_VARIANT.test(place) : () => true
  const all = findings.filter(({ file, place }) => file !== show(path) || isAbout(place))
  // alone, because a long list of findings about other files has an end
  const own = findingsOf(readPackage(new Map([[path, files.get(path)!]])).problems.filter((one) => one.file === path && isAbout(pathText(one.path))), show)
  return own.length > 0 ? own : all.filter(({ file, severity, code }) => severity === 'error' && file === show(path) && !NOT_APPROVED.has(code))
}

/** A variant as its file has it, with the field that chooses it and nothing of the others. */
function aloneInRule(content: EntryContent): Record<string, unknown> {
  const { state: _state, ...body } = variantOfEntry({ content, state: 'draft' })
  return { id: content.rule, table: { variants: { by: content.by, of: [body] } } }
}

async function signerFrom(word: string, around: Surroundings): Promise<{ signer: Signer; notes: string[] }> {
  const { bytes, name, openToOthers } = readNamed(word, around, 'the file of a private key', 10_000)
  const key = await keySigner(new TextDecoder().decode(bytes))
  if (!key.ok) throw new CommandError(EXIT.problem, 'wrong_key', `${name}: ${key.message}`)
  return { signer: key.signer, notes: openToOthers ? [`Others on this machine may read ${name}. Make it yours alone: chmod 600 ${name}`] : [] }
}

export const mapApprove: Command = {
  name: 'map approve',
  summary: 'Approve entries of the business map, one at a time, with your key',
  words: '[folder]',
  options: {
    entry: { value: '<entry>', many: true, says: 'Only this one, such as object/invoice, or the path of its file. Without it, all that wait, one after the other.' },
    by: { value: '<person>', says: 'Who you are, such as person:mia@acme.test. Without it, the command asks.' },
    'key-file': { value: '<file>', says: 'Your private key, from "nexgile-agents keygen". Without it, the command asks where it is.' },
    note: { value: '<text>', says: 'A sentence about your decision. It stands in the approval.' },
  },
  more: 'For teams without Studio. It shows the source and the content of each entry and asks you to type its id. It works only in a terminal,\nso no build approves by accident. Your approval holds for exactly this content; the first change of it makes a draft again.',
  examples: [
    { line: 'nexgile-agents map approve shop --by person:mia@acme.test --key-file ~/keys/mia.pem', says: 'Shows every entry that waits, one after the other.' },
    { line: 'nexgile-agents map approve --entry object/invoice', says: 'Asks for one entry of the package in this folder.' },
  ],
  exits: { 0: 'What you approved is written. What you left out waits.', 1: 'The entry has an error, belongs to somebody else, or the key is none.', 2: 'Wrong use, no terminal, or no such folder, file or entry.', 130: 'Stopped with Ctrl+C. What you had approved before stays.' },
  async run({ words, options, lists }, around): Promise<Result> {
    const { ask } = around
    if (!ask) throw new CommandError(EXIT.wrongUse, 'no_terminal', 'Only a person approves, so this command needs a terminal where it can ask one. It does not work in a build, with --yes or with --json.')
    const { note } = options
    if (note !== undefined && note.length > PACKAGE_LIMITS.reason) throw wrongUse(`--note has at most ${PACKAGE_LIMITS.reason} characters.`)
    const read = async (): Promise<MapFolder | Finding[]> => {
      const map = await readMapFolder(words[0], around, new Date().toISOString())
      return map.ok ? map.folder : map.findings
    }
    const first = await read()
    if (Array.isArray(first)) return { exit: EXIT.problem, json: {}, findings: first }

    const wanted = lists.entry?.map(entryIn)
    const all = new Map(first.disk.map.entries.map((entry) => [keyOf(entry), entry]))
    for (const key of wanted ?? []) if (!all.has(key)) throw wrongUse(`There is no ${key} in the package.`)
    const isWaiting = ({ state }: MapEntry): boolean => state !== 'approved'
    const order = ['object', 'match', 'link', 'thing', 'number', 'word', 'example', 'read', 'rule', 'variant', 'action']
    const waiting = wanted ? wanted.map((key) => all.get(key)!) : [...all.values()].filter(isWaiting).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.content.id < b.content.id ? -1 : 1))
    const { findings } = checkFiles(first.files, first.show)
    const errors = new Map(waiting.map((entry) => [keyOf(entry), errorsOf(entry, first, findings)]))
    const complete = waiting.filter((entry) => errors.get(keyOf(entry))!.length === 0)
    if (wanted && complete.length < waiting.length) return { exit: EXIT.problem, json: {}, findings: [...errors.values()].flat(), notes: ['An entry with an error cannot be approved.'] }
    const unfinished = waiting.length - complete.length
    const toRepair = unfinished > 0 ? [`${unfinished} more cannot be approved yet, because something is missing in them: "nexgile-agents check" says what.`] : []
    if (complete.length === 0) return { exit: EXIT.ok, json: {}, notes: ['No entry waits for an approval.', ...toRepair] }

    const by = options.by ?? (await ask('Who are you, such as person:mia@acme.test? ')).trim()
    if (!PersonSchema.safeParse(by).success) throw wrongUse('You are a person, written as person:mia@acme.test.')
    const { signer, notes } = await signerFrom(options['key-file'] ?? (await ask('Where is the file of your private key? ')).trim(), around)

    const approved: string[] = []
    const others: string[] = []
    for (const [at, entry] of complete.entries()) {
      const key = keyOf(entry)
      const path = pathOfKey(key)
      const owner = entry.content.owner!
      const role = owner.startsWith('role:') ? owner : undefined
      if (!role && owner !== by) {
        if (wanted) throw new CommandError(EXIT.problem, 'not_the_owner', `${key} belongs to ${owner}, and only this person can approve it.`)
        others.push(key)
        continue
      }
      // as its author wrote it, but without the approval that the file may still have from before
      const text = new TextDecoder().decode(entry.kind === 'variant' ? bytesOfDraft(path, aloneInRule(entry.content)) : bytesOfDraft(path, entry.content, ownText(first, path)))
      const before = [...shownEntry(entry, text, `${at + 1} of ${complete.length}`), `You approve it as ${by}${role ? `, and say that you have the role ${role.slice(5)}, to which it belongs` : ''}.`]
      let answer = (await ask(`Type "${entry.content.id}" to approve exactly this. Enter leaves it as it is: `, before)).trim()
      while (answer !== '' && answer !== entry.content.id) answer = (await ask(`That is not "${entry.content.id}". Type it, or press Enter: `)).trim()
      if (answer === '') continue

      // somebody may have written into the file while this person was reading
      const now = await read()
      if (Array.isArray(now)) return { exit: EXIT.problem, json: {}, findings: now }
      const latest = now.disk.map.entries.find((one) => keyOf(one) === key)
      const changed = latest && (await approve(latest, { by: { kind: 'person', id: by as `person:${string}`, roles: role ? [role] : [] }, at: new Date().toISOString(), today: today(), seen: await entryDigest(entry), ...(note === undefined ? {} : { note }) }))
      if (!changed?.ok) throw new CommandError(EXIT.problem, changed?.code ?? 'content_changed', `${key} was not approved. ${changed?.message ?? 'Its file is gone.'}`)
      const { approved: approval } = changed.entry
      const bytes = bytesOfDraft(path, valueWith(now.files, now.disk.map, changed.entry)!, ownText(now, path))
      const signature = await signApproval({ package: nameOf(now), entry: { kind: entry.kind, id: entry.content.id }, as: role, approved: approval! }, signer)
      const entries = now.disk.map.entries.map((one) => (keyOf(one) === key ? changed.entry : one))
      await now.write(new Map([[path, bytes]]), { ...now.disk, map: { ...now.disk.map, entries }, written: { ...now.disk.written, [writtenKeyOf(entry.kind, entry.content.id)]: await digestOf(bytes) }, approvals: { ...now.disk.approvals, [key]: signature } })
      approved.push(now.show(path))
    }
    const left = complete.length - approved.length - others.length
    return {
      exit: EXIT.ok,
      json: {},
      lines: approved,
      notes: [`${approved.length} approved${left > 0 ? `, ${left} left as ${left === 1 ? 'it was' : 'they were'}` : ''}.`, ...(others.length > 0 ? [`${others.length} belong${others.length === 1 ? 's' : ''} to somebody else: ${others.join(', ')}.`] : []), ...toRepair, ...notes],
    }
  },
}
