/**
 * `office serve` is the service that opens files of old Office programs, a program of its own from an image that has LibreOffice (FIL-3).
 * `office state` and `office try` ask it as the Runtime does, so whoever installs it sees whether it works.
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { createDocumentReader, OfficeAway, officeProcess, readAny, RemoteOffice, serveOffice, WHY_UNREADABLE } from '@nexgile/agent-runtime/documents'
import { errorWords, jsonLog, type Log } from './log.ts'
import type { Output } from './main.ts'
import { OFFICE_SETTINGS, type OfficeSettings, readOfficeSettings } from './office-settings.ts'
import { DEFAULT_SETTINGS, readSettings, SettingsError } from './settings.ts'
import { VERSION } from './version.ts'

export const OFFICE_USAGE = `Usage: office serve [--settings <office.yaml>]
                the service that opens files of old Office programs (.doc, .xls, .ppt, .odt, .rtf), until it is told to stop
       office check [--settings <office.yaml>]
                reads its settings and says everything that is wrong with them
       office state [--settings <runtime.yaml>]
                asks the service that the settings of the Runtime name how it is
       office try <file> [--settings <runtime.yaml>]
                prints the text of a file as an agent gets it`

export type OfficeCommand = { what: 'serve' | 'check' | 'state'; settings?: string } | { what: 'try'; file: string; settings?: string }

/** Null: this is no such command. */
export function readOfficeCommand(args: string[]): OfficeCommand | null {
  const [what, ...rest] = args
  try {
    const { values, positionals } = parseArgs({ args: rest, options: { settings: { type: 'string' } }, allowPositionals: true })
    if (values.settings === '') return null
    const settings = values.settings !== undefined && { settings: values.settings }
    if (what === 'try') return positionals.length === 1 && positionals[0] ? { what, file: positionals[0], ...settings } : null
    return (what === 'serve' || what === 'check' || what === 'state') && positionals.length === 0 ? { what, ...settings } : null
  } catch {
    return null
  }
}

/** The program with which LibreOffice is started. */
const COMMAND = 'soffice'

/** Opens the port of the service. For tests and for `office serve`. */
export function startOffice({ listen, key, atOnce }: OfficeSettings, log: Log = jsonLog()): { url: string; stop(): Promise<void> } {
  try {
    return serveOffice({
      reader: officeProcess(atOnce), atOnce, key, version: VERSION, listen,
      onRead: ({ do: what, type, bytes, ms, ended }) => log.info('file_opened', { do: what, type, bytes, ms, ended }),
      onError: (error) => log.error('request_failed', errorWords(error)),
    })
  } catch (error) {
    const code = (error as { code?: unknown }).code
    throw new SettingsError([{ field: 'listen', message: code === 'EADDRINUSE' ? `the port ${listen.port} is taken by another program` : `the program cannot listen there (${String(code ?? 'unknown error')})` }])
  }
}

/** Runs the command; the answer is the exit code. */
export async function officeCommand(command: OfficeCommand, output: Output, env: Record<string, string | undefined>, untilStopped: (endsWithInput?: boolean) => AbortSignal): Promise<number> {
  const isService = command.what === 'serve' || command.what === 'check'
  const path = command.settings ?? (isService ? env.NEXGILE_AGENTS_OFFICE_SETTINGS || OFFICE_SETTINGS : env.NEXGILE_AGENTS_SETTINGS || DEFAULT_SETTINGS)
  try {
    if (isService) {
      const settings = readOfficeSettings(path, env)
      if (command.what === 'check') {
        output.out(`${path}: every setting can be read.`)
        return 0
      }
      if (Bun.which(COMMAND, { PATH: env.PATH ?? '' }) === null) {
        output.err(`LibreOffice ("${COMMAND}") is not here. The image "agent-office" of the release has it.`)
        return 1
      }
      const told = untilStopped(settings.endsWithInput)
      const log = jsonLog()
      const service = startOffice(settings, log)
      log.info('listening', { host: settings.listen.host, port: Number(new URL(service.url).port), files: settings.atOnce })
      if (!told.aborted) await new Promise((resolve) => told.addEventListener('abort', resolve, { once: true }))
      await service.stop()
      log.info('stopped')
      return 0
    }
    const { office } = readSettings(path, env)
    if (office === null) {
      output.err(`${path}: "office" is missing, so this Runtime has no service that opens files of old Office programs.`)
      return 1
    }
    return await ask(command, new RemoteOffice(office), output, untilStopped())
  } catch (err) {
    if (!(err instanceof SettingsError)) throw err
    output.err(`${path}: ${err.problems.length === 1 ? 'a setting is' : `${err.problems.length} settings are`} wrong.\n${err.message}`)
    return 2
  }
}

async function ask(command: Extract<OfficeCommand, { what: 'state' | 'serve' | 'check' }> | Extract<OfficeCommand, { what: 'try' }>, office: RemoteOffice, output: Output, signal: AbortSignal): Promise<number> {
  try {
    if (command.what !== 'try') {
      const { version, atWork, waiting, atOnce } = await office.state()
      output.out(`The service for files of old Office programs works. Its version is ${version}. At this moment it opens ${atWork} of at most ${atOnce} files, and ${waiting} wait.`)
      return 0
    }
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(readFileSync(command.file))
    } catch (err) {
      output.err(`${command.file} cannot be read (${(err as NodeJS.ErrnoException).code ?? 'unknown error'}).`)
      return 2
    }
    const read = await readAny(createDocumentReader({ office }), { name: basename(command.file), bytes }, true, signal)
    if (read.kind === 'unreadable') {
      output.err(WHY_UNREADABLE[read.why])
      return 1
    }
    for (const note of read.notes) output.err(note)
    for (const { place, text } of read.parts) output.out(place === '' ? text : `[${place}]\n${text}`)
    return 0
  } catch (err) {
    if (err instanceof OfficeAway) {
      output.err(`The service for files of old Office programs cannot be used now: ${err.why}`)
      return 1
    }
    if (signal.aborted) return 1
    throw err
  }
}
