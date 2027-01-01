/**
 * `office serve` is the service that opens files of old Office programs (FIL-3) and prints files as PDFs (FIL-4), a program of its own from an image that
 * has LibreOffice. `office state`, `office try` and `office print` ask it as the Runtime does, so whoever installs it sees whether it works.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { kindOfBytes } from '@nexgile/agent-spec/file-kinds'
import { takeAwayLeft } from '@nexgile/file-readers/folders'
import { createDocumentReader, createPrinter, OfficeAway, officeProcess, PRINTED_TYPES, type PrintedType, readAny, RemoteOffice, serveOffice, WHY_UNREADABLE } from '@nexgile/agent-runtime/documents'
import { errorWords, jsonLog, type Log } from './log.ts'
import type { Output } from './main.ts'
import { OFFICE_SETTINGS, type OfficeSettings, readOfficeSettings } from './office-settings.ts'
import { DEFAULT_SETTINGS, readSettings, SettingsError } from './settings.ts'
import { VERSION } from './version.ts'

export const OFFICE_USAGE = `Usage: office serve [--settings <office.yaml>]
                the service that opens files of old Office programs (.doc, .xls, .ppt, .odt, .rtf) and prints files as PDFs, until it is told to stop
       office check [--settings <office.yaml>]
                reads its settings and says everything that is wrong with them
       office state [--settings <runtime.yaml>]
                asks the service that the settings of the Runtime name how it is
       office try <file> [--settings <runtime.yaml>]
                prints the text of a file as an agent gets it
       office print <file> <pdf> [--settings <runtime.yaml>]
                writes a file of Word, Excel or PowerPoint as a PDF, as a step of a workflow gets it: with it, somebody sees a template with the fonts of the service`

export type OfficeCommand = { what: 'serve' | 'check' | 'state'; settings?: string } | { what: 'try'; file: string; settings?: string } | { what: 'print'; file: string; pdf: string; settings?: string }

/** Null: this is no such command. */
export function readOfficeCommand(args: string[]): OfficeCommand | null {
  const [what, ...rest] = args
  try {
    const { values, positionals } = parseArgs({ args: rest, options: { settings: { type: 'string' } }, allowPositionals: true })
    if (values.settings === '') return null
    const settings = values.settings !== undefined && { settings: values.settings }
    if (what === 'try') return positionals.length === 1 && positionals[0] ? { what, file: positionals[0], ...settings } : null
    if (what === 'print') return positionals.length === 2 && positionals[0] && positionals[1] ? { what, file: positionals[0], pdf: positionals[1], ...settings } : null
    return (what === 'serve' || what === 'check' || what === 'state') && positionals.length === 0 ? { what, ...settings } : null
  } catch {
    return null
  }
}

/** The program with which LibreOffice is started. */
const COMMAND = 'soffice'

/** Opens the port of the service. For tests and for `office serve`. */
export function startOffice({ listen, key, oldKey, atOnce }: OfficeSettings, log: Log = jsonLog()): { url: string; stop(): Promise<void> } {
  try {
    return serveOffice({
      reader: officeProcess(atOnce), atOnce, key, oldKey, version: VERSION, listen,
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
      const lookNoMore = takeAwayLeft()
      log.info('listening', { host: settings.listen.host, port: Number(new URL(service.url).port), files: settings.atOnce })
      if (!told.aborted) await new Promise((resolve) => told.addEventListener('abort', resolve, { once: true }))
      lookNoMore()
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

async function ask(command: OfficeCommand, office: RemoteOffice, output: Output, signal: AbortSignal): Promise<number> {
  try {
    if (command.what !== 'try' && command.what !== 'print') {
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
    if (command.what === 'print') return await print(command, bytes, office, output, signal)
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

const WHY_NOT_PRINTED = { not_here: 'the service has no LibreOffice.', too_much: 'it takes more than a minute or 1 GB of memory.', broken: 'LibreOffice cannot read it.' } as const

async function print({ file, pdf }: Extract<OfficeCommand, { what: 'print' }>, bytes: Uint8Array, office: RemoteOffice, output: Output, signal: AbortSignal): Promise<number> {
  const { type } = await kindOfBytes(bytes, basename(file))
  if (!Object.hasOwn(PRINTED_TYPES, type)) {
    output.err(`${file} is no file of Word (.docx), Excel (.xlsx) or PowerPoint (.pptx).`)
    return 2
  }
  const printed = await createPrinter(office).print(type as PrintedType, bytes, signal)
  if (!printed.ok) {
    output.err(`${file} cannot be printed: ${WHY_NOT_PRINTED[printed.why]}`)
    return 1
  }
  try {
    writeFileSync(pdf, printed.pdf)
  } catch (err) {
    output.err(`${pdf} cannot be written (${(err as NodeJS.ErrnoException).code ?? 'unknown error'}).`)
    return 2
  }
  output.out(`${pdf} is written: ${Math.ceil(printed.pdf.length / 1024).toLocaleString('en-US')} KB.`)
  return 0
}
