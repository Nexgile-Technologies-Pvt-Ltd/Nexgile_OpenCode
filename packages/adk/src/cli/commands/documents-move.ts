import { join } from 'node:path'
import { ownConnections, toBase, type ToBase } from '@nexgile/agent-spec/documents'
import { readPackage, writePackage } from '@nexgile/agent-spec/files'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import { filePath, idProblem, type AgentPackage } from '@nexgile/agent-spec/schema'
import { type Base, basesOf, bring, isOpenTo, makeBase, saidOtherwise, setBase } from '../bases.ts'
import type { Command, Result } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { checkFiles } from '../findings.ts'
import { openFiles } from '../folder.ts'
import { listed } from '../releases.ts'
import { connect, RUNTIME_EXITS, RUNTIME_OPTIONS } from '../runtime.ts'
import { count } from '../text.ts'
import { writeWhole } from '../whole-file.ts'

const ADMINISTRATOR = 'administrator'
const FILE = filePath('connections')
const refused = (code: string, message: string): CommandError => new CommandError(EXIT.problem, code, message)

/** The connection that somebody means, or why nobody can tell. */
function connectionOf(pkg: AgentPackage, given: string | undefined, base: string): { name: string; isDone: boolean } {
  const all = pkg.connections?.connections ?? {}
  const leadsThere = (name: string) => all[name]!.kind === 'knowledge' && all[name]!.base === base
  if (given !== undefined) {
    if (!Object.hasOwn(all, given)) throw wrongUse(`There is no connection "${given}" in this package.${Object.keys(all).length === 0 ? '' : ` There are: ${Object.keys(all).join(', ')}.`}`)
    return { name: given, isDone: leadsThere(given) }
  }
  const own = ownConnections(pkg)
  if (own.length > 1) throw wrongUse(`Several connections of this package lead to its documents: ${own.join(', ')}. Say which one: --connection ${own[0]}.`)
  if (own.length === 1) return { name: own[0]!, isDone: false }
  const done = Object.keys(all).find(leadsThere)
  if (done !== undefined) return { name: done, isDone: true }
  throw refused('no_documents', `No connection of this package leads to its own documents ("kind: documents" in ${FILE}), so there is nothing to move.`)
}

function whyNot({ why, reads }: Extract<ToBase, { ok: false }>, name: string): CommandError {
  if (why === 'facts') return refused('facts', `${count(reads.length, 'read')} of the connection "${name}" give${reads.length === 1 ? 's' : ''} facts of the documents (${reads.join(', ')}), and facts are kept with the documents of the package. Give the reads that search a connection of their own, and move that one with --connection.`)
  if (why === 'no_documents') return refused('no_documents', 'This package has no documents, so there is nothing to move.')
  return refused('not_documents', `The connection "${name}" does not lead to the documents of this package. Only one of the kind "documents" can be moved.`)
}

export const documentsMove: Command = {
  name: 'documents move',
  summary: 'Move the documents of a package into a knowledge base of an area, which many agents share',
  words: '[folder]',
  options: {
    base: { value: '<name>', says: 'The knowledge base, such as refund-rules. It is made when it is not there. Needed.' },
    connection: { value: '<name>', says: 'The connection of the package that leads to its documents. Needed only when there are several.' },
    title: { value: '<text>', says: 'How people see a base that is made. Without it: the title of the connection.' },
    owner: { value: '<role>', says: `The role that answers for a base that is made. Without it: the owner of the package if that is a role, else ${ADMINISTRATOR}.` },
    replace: { says: 'Documents of the same name that say something else in the base are replaced. Without it nothing is changed then.' },
    ...RUNTIME_OPTIONS,
  },
  more: 'The documents come into the base, and the connection of the package leads there from then on. The agents and their reads stay as they are.\nIn the package the documents stay for its tests and tries only. Runs of the active release go on with its own documents until a new\nrelease is active. The access key needs the role builder or administrator.',
  examples: [
    { line: 'nexgile-agents documents move --base refund-rules', says: 'Moves the documents of the package in this folder.' },
    { line: 'nexgile-agents documents move refund --base refund-rules --title "Refund rules" --owner finance-lead', says: 'Makes the base under this title, and the finance leads answer for it.' },
  ],
  exits: { 0: 'The documents are in the base and the package leads there, now or before.', 1: 'The package has nothing to move or has an error, the area has no knowledge bases, a document says something else in the base, or a file cannot be written.', 2: 'Wrong use, a folder that does not exist, or no address or access key.', ...RUNTIME_EXITS },
  async run(call, around): Promise<Result> {
    const { words, options: { base: id, connection, title, owner }, switches } = call
    if (id === undefined) throw wrongUse('Say which knowledge base: --base refund-rules.')
    const wrongId = idProblem(id) ?? (/^[a-z]/.test(id) && id.length <= 63 ? null : 'It begins with a letter and has at most 63 characters.')
    if (wrongId !== null) throw wrongUse(`"${id}" cannot be the name of a knowledge base. ${wrongId}`)
    const { folder, files, findings: unread, show } = openFiles(words[0], around)
    const read = readPackage(files)
    if (!read.ok || unread.length > 0) {
      const { findings, hidden } = checkFiles(files, show, unread)
      return { exit: EXIT.problem, json: {}, findings, hidden }
    }
    const pkg = read.package.model as AgentPackage
    const { name, isDone } = connectionOf(pkg, connection, id)
    if (isDone) return { exit: EXIT.ok, json: { base: id, connection: name, written: [] }, notes: [`The connection "${name}" leads to the knowledge base "${id}" already. Nothing was changed.`] }
    const moved = toBase(pkg, { connection: name, base: id })
    if (!moved.ok) throw whyNot(moved, name)
    const written = writePackage(moved.package, read.package)
    if (!written.ok) throw new Error('The changed connection could not be written as a file')
    // what was wrong before is for "check". This may only not make it worse
    const errorsOf = (of: Map<string, Uint8Array>) => checkFiles(of, show).findings.filter(({ severity }) => severity === 'error')
    const known = new Set(errorsOf(files).map(({ file, code, message }) => `${file} ${code} ${message}`))
    const wrong = errorsOf(written.files).filter(({ file, code, message }) => !known.has(`${file} ${code} ${message}`))
    if (wrong.length > 0) return { exit: EXIT.problem, json: {}, findings: wrong }

    const runtime = await connect(call, around)
    const { name: area } = runtime.area
    const bases = await basesOf(runtime)
    if (bases === null) throw refused('feature_off', `${area} has no knowledge bases. ${howToTurnOn(['knowledge'])}`)
    const { manifest, connections } = pkg
    const there = bases.find((one) => one.id === id)
    let base: Base
    if (there === undefined) {
      const ownerRole = owner ?? (manifest.owner.startsWith('role:') ? manifest.owner.slice('role:'.length) : ADMINISTRATOR)
      // the key that makes it brings the documents too, also when others own the base
      base = await makeBase(runtime, { id, title: title ?? connections!.connections[name]!.title ?? manifest.title, owner: ownerRole, editors: ownerRole === 'builder' ? [] : ['builder'], agents: [manifest.name] })
    } else {
      if (!there.may.change) throw new CommandError(EXIT.notAllowed, 'forbidden', `The knowledge base "${id}" is there, and this access key may not change its documents. Its owner is the role ${there.owner}. Nothing was changed.`)
      const others = switches.has('replace') ? [] : await saidOtherwise(runtime, there, moved.documents)
      if (others.length > 0) {
        throw new CommandError(EXIT.problem, 'says_otherwise', `The knowledge base "${id}" has ${listed(others, 'document')} already, and ${others.length === 1 ? 'it says' : 'they say'} something else there${there.may.search ? '' : ', or nobody can tell with this access key'}. Nothing was changed. Compare them, and then replace those of the base with --replace, or take another base.`, { documents: others })
      }
      base = there
    }
    const brought = await bring(runtime, id, moved.documents)
    if (!isOpenTo(base, manifest.name) && base.may.set) base = await setBase(runtime, id, { agents: [...base.agents, manifest.name] })

    await writeWhole(written.changed.map((path) => ({ path: join(folder, path), bytes: written.files.get(path)! })), 'replace', (path) => show(path.slice(folder.length + 1)))
    const documents = moved.documents.map((one) => one.id)
    return {
      exit: EXIT.ok,
      json: { area: runtime.area.id, base: id, made: there === undefined, connection: name, reads: moved.reads, documents, unreadable: brought.unreadable, version: brought.version, answers: brought.answers, isOpen: isOpenTo(base, manifest.name), written: written.changed.map(show) },
      lines: written.changed.map((path) => `${show(path)} changed: the connection "${name}" leads to the knowledge base "${id}".`),
      notes: [
        there === undefined ? `The knowledge base "${id}" was made in ${area}. The role ${base.owner} answers for it.` : `The knowledge base "${id}" was there already in ${area}.${title !== undefined || owner !== undefined ? ' Its title and its owner stay as they are.' : ''}`,
        `${count(documents.length, 'document')} of the package ${documents.length === 1 ? 'is' : 'are'} in its version ${brought.version}, ${brought.answers ? 'which answers now.' : 'which answers when its owner has approved it.'}`,
        ...(brought.unreadable.length === 0 ? [] : [`Nobody can read anything in ${listed(brought.unreadable, 'document')}, so ${brought.unreadable.length === 1 ? 'it is' : 'they are'} not in the base.`]),
        ...(moved.reads.length === 0 ? [] : [`${listed(moved.reads, 'read').replace(/^t/, 'T')} of the package search${moved.reads.length === 1 ? 'es' : ''} there with the next release.`]),
        ...(isOpenTo(base, manifest.name) ? [] : [`The base is not open to the package "${manifest.name}" yet. Whoever owns it puts the package on its list.`]),
        'In the package the documents stay for its tests and tries only. Correct a text in the knowledge base from now on, without a release.',
        'Next: "nexgile-agents test", and then a new version of the package with sign, install and activate.',
      ],
    }
  },
}
