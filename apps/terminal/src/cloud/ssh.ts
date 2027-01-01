/**
 * SSH into a cloud workspace (CLI-4, docs/cloud/ssh.md), with the `ssh` of this computer:
 *
 *     nexgile cloud ssh [workspace] [-- command …]
 *     nexgile cloud ssh-config                    the workspaces are then known to ssh, scp, rsync and every editor, as `<workspace>.nexgile`
 *     nexgile cloud ssh-line <place>              what ssh starts to get there; it speaks through this program's input and output
 */
import { spawn } from 'node:child_process'
import { Duplex } from 'node:stream'
import { UsageError } from '../args'
import type { CloudArgs } from './args'
import { openLine, whyNoLine } from './line'
import { type CloudPlace, type CloudWay, findPlace, HOST_END, placesIn, placesOf, wayOf, whyNoTicket } from './place'
import { NapsOnDisk } from './naps'
import { remotesHere } from './remotes'
import { include, keyIn, keyOfComputer, knowHost, ownKey, removeAll, sshConfigFile, type SshPlace, sshPlace, writeConfig } from './ssh-files'
import { EXIT, type ExitCode, FailedError } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { clean } from '../screen/text'

export interface Ssh {
  way: CloudWay
  at: SshPlace
  remotes(): string[]
  /** Only the workspaces of this organisation are meant. */
  org?: string
}

type Args = Pick<CloudArgs, 'rest' | 'behind' | 'isJson' | 'identity' | 'isRemove' | 'org'>
const sshHere = (here: Here): Ssh => ({ way: wayOf(here), at: sshPlace(), remotes: () => remotesHere(here.folder) })

const MOST_SHOWN = 20

/** Writes the program's file when it is there, or when it is needed: a workspace that is new since then gets its name. */
function renew(at: SshPlace, places: CloudPlace[], key?: string): void {
  // a key of the person's own that was named once stays
  const file = key ?? keyIn(at)
  if (file === undefined) keyOfComputer(at)
  writeConfig(at, { places, ...(file === undefined ? {} : { key: file }) })
}

export const cloudSshConfig = (here: Here, args: Args, output: Output): Promise<ExitCode> => sshConfig(sshHere(here), args, output)

export async function sshConfig({ way, at }: Ssh, args: Args, output: Output): Promise<ExitCode> {
  if (args.rest.length > 0 || args.org !== undefined) throw new UsageError('nexgile cloud ssh-config takes no name and no organisation: it writes all your workspaces.')
  if (args.isRemove) {
    const had = removeAll(at)
    output.note(had ? 'Taken away: the line in ~/.ssh/config and the folder ~/.ssh/nexgile, with its key.' : 'There was nothing of nexgile in ~/.ssh.')
    return EXIT.done
  }
  const key = args.identity === undefined ? undefined : ownKey(args.identity).file
  const places = await placesOf(way)
  // without --identity the program's own key again
  if (key === undefined) keyOfComputer(at)
  writeConfig(at, { places, ...(key === undefined ? {} : { key }) })
  include(at)
  if (args.isJson) output.out(JSON.stringify({ config: sshConfigFile(at), hosts: places.map(({ host, id, name, organisation }) => ({ host: host + HOST_END, workspace: { id, name }, organisation })) }))
  else if (places.length === 0) output.note('~/.ssh/config is ready. There is no cloud workspace yet in which you may work: run this again when there is one.')
  else {
    output.lines([
      ...places.slice(0, MOST_SHOWN).map(({ host }) => [{ text: '✓ ', style: { tone: 'good' as const } }, { text: `~/.ssh/config knows ${host}${HOST_END}` }]),
      ...(places.length > MOST_SHOWN ? [[{ text: `  and ${places.length - MOST_SHOWN} more` }]] : []),
    ])
  }
  return EXIT.done
}

export const cloudSsh = (here: Here, args: Args, output: Output, org?: string): Promise<ExitCode> => ssh({ ...sshHere(here), ...(org !== undefined && { org }) }, args, output, () => here.engine.close())

/** `done` is called before ssh starts: from then on this program only waits. */
export async function ssh({ way, at, remotes, org }: Ssh, args: Args, output: Output, done: () => void = () => {}, program = 'ssh'): Promise<ExitCode> {
  if (args.isJson) throw new UsageError('nexgile cloud ssh gives you what the workspace says, word for word. --json does not go with it.')
  // `nexgile cloud ssh -- npm test` names no workspace
  const isNamed = args.rest.length > args.behind
  const word = isNamed ? args.rest[0] : undefined
  const command = isNamed ? args.rest.slice(1) : args.rest
  const places = await placesOf(way)
  const place = findPlace(placesIn(places, org), word, remotes)
  renew(at, places, args.identity === undefined ? undefined : ownKey(args.identity).file)
  if (word === undefined) output.note(`${place.name}:`)
  new NapsOnDisk(at, place.id).forget()
  done()
  const isTerminal = process.stdin.isTTY === true && process.stdout.isTTY === true
  // the file of the program alone: what stands in ~/.ssh/config for every computer may not fit
  const words = ['-F', sshConfigFile(at), ...(command.length > 0 && isTerminal ? ['-t'] : []), place.host + HOST_END, ...command]
  return runHere(program, words)
}

/** The program has this terminal until it ends; its number is ours. */
function runHere(program: string, words: string[]): Promise<ExitCode> {
  // Ctrl+C is for the program that runs there
  const ignore = () => {}
  process.on('SIGINT', ignore)
  return new Promise<ExitCode>((resolve, reject) => {
    const child = spawn(program, words, { stdio: 'inherit', windowsHide: false })
    child.on('error', (error: NodeJS.ErrnoException) => reject(new FailedError(error.code === 'ENOENT'
      ? 'There is no program ssh on this computer. On Linux it is the package openssh-client, on Windows the optional feature "OpenSSH Client".' : error.message)))
    child.on('close', (code, signal) => resolve((code ?? (signal === 'SIGINT' ? 130 : 1)) as ExitCode))
  }).finally(() => process.off('SIGINT', ignore))
}

export const cloudSshLine = (here: Here, args: Args, output: Output): Promise<ExitCode> =>
  sshLine(sshHere(here), args, output, { stream: throughThisProgram(), env: here.env, done: () => here.engine.close() })

/** `<organisation>/<workspace>/<its name as a computer>`, as `ssh-files.ts` writes it. */
export async function sshLine({ way, at }: Pick<Ssh, 'way' | 'at'>, args: Args, output: Pick<Output, 'note'>, { stream, env, done = () => {} }: { stream: Duplex; env?: Record<string, string>; done?: () => void }): Promise<ExitCode> {
  const [orgId, workspaceId, name] = (args.rest[0] ?? '').split('/')
  if (!orgId || !workspaceId || !name || args.rest.length > 1) throw new UsageError('nexgile cloud ssh-line is for ssh itself. Use: nexgile cloud ssh')
  const key = args.identity === undefined ? { kind: 'ssh' as const, key: keyOfComputer(at) } : { kind: 'ssh' as const, key: ownKey(args.identity).open, isOwn: true }
  const ticket = await way.ticket({ orgId, workspaceId }, key)
  if (ticket.state !== 'open') throw new FailedError(whyNoTicket(ticket, name).words)
  done()
  const naps = new NapsOnDisk(at, workspaceId)
  const line = await openLine({ address: ticket.address, ticket: ticket.ticket, wake: naps.mayWake(), ...(env && { env }), onWaking: () => output.note(`${clean(ticket.workspace.name)} starts. This takes a moment.`) })
  if ('no' in line) naps.heard(line.no)
  if ('no' in line) throw new FailedError(whyNoLine(line.no, { name: clean(ticket.workspace.name) }))
  // ssh looks into the file when the first bytes come
  if (line.about.hostKey) await knowHost(at, name + HOST_END, line.about.hostKey)
  const why = await line.carry(stream)
  naps.heard(why)
  if (why) output.note(whyNoLine(why, { name: clean(ticket.workspace.name) }))
  return why ? EXIT.failed : EXIT.done
}

/** The input and the output of this program as one stream. */
export function throughThisProgram(input: NodeJS.ReadableStream & { destroy?(): void } = process.stdin, output: NodeJS.WritableStream = process.stdout): Duplex {
  const stream = new Duplex({
    read() { input.resume() },
    write(chunk: Buffer, _encoding, done) { output.write(chunk, done) },
    final(done) { output.end(done) },
    destroy(error, done) {
      input.destroy?.()
      done(error)
    },
  })
  input.on('data', (chunk: Buffer) => { if (!stream.push(chunk)) input.pause() })
  input.on('end', () => stream.push(null))
  input.on('error', () => stream.destroy())
  output.on('error', () => stream.destroy())
  input.pause()
  return stream
}

