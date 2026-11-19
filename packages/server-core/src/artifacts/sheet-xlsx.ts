/**
 * XLSX export of a sheet artifact (ART-43, #276): the sheet as `xlsx_tool.py build`'s spec
 * (`sheetToXlsxSpec`: formulas stay formulas, formats, column widths, frozen panes), built by the
 * bundled tool with the app's own Python runtime, so the workbook is the same one the agent's
 * `xlsx-tool build` writes. Runs on the workspace server, where the tool and runtime are.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSheetContent, sheetToXlsxSpec } from '@nexgile/shared/artifact-types/sheet'
import { resolveScriptRuntime } from '@nexgile/session-tools-core'

const BUILD_TIMEOUT_MS = 120_000

export class SheetExportError extends Error {
  constructor(
    readonly code: 'invalid' | 'no_runtime' | 'failed',
    message: string,
  ) {
    super(message)
    this.name = 'SheetExportError'
  }
}

/** Where the bundled scripts are: the app sets NEXGILE_SCRIPTS at start. */
export function xlsxToolPath(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.NEXGILE_SCRIPTS ? join(env.NEXGILE_SCRIPTS, 'xlsx_tool.py') : null
}

function run(command: string, args: string[], timeoutMs: number): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let output = ''
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-4000)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: null, output: String(error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, output })
    })
  })
}

/** The workbook's bytes for a sheet artifact's content (its JSON as stored). */
export async function exportSheetXlsx(content: string, options: { script?: string | null; timeoutMs?: number } = {}): Promise<Uint8Array> {
  const parsed = parseSheetContent(content)
  if (!parsed.ok) throw new SheetExportError('invalid', parsed.error)
  const script = options.script === undefined ? xlsxToolPath() : options.script
  if (!script) throw new SheetExportError('no_runtime', 'The spreadsheet tool is not available (NEXGILE_SCRIPTS is not set).')
  let runtime: { command: string; argsPrefix: string[] }
  try {
    runtime = resolveScriptRuntime('python3')
  } catch (error) {
    throw new SheetExportError('no_runtime', error instanceof Error ? error.message : String(error))
  }
  const dir = await mkdtemp(join(tmpdir(), 'nexgile-sheet-xlsx-'))
  try {
    const specPath = join(dir, 'spec.json')
    const out = join(dir, 'sheet.xlsx')
    await writeFile(specPath, JSON.stringify(sheetToXlsxSpec(parsed.content)), 'utf8')
    // --recalc never: Excel and LibreOffice calculate formulas on open; nothing else needs LibreOffice here.
    const result = await run(runtime.command, [...runtime.argsPrefix, script, 'build', out, '--spec', specPath, '--recalc', 'never'], options.timeoutMs ?? BUILD_TIMEOUT_MS)
    if (result.code !== 0) throw new SheetExportError('failed', result.output.trim() || `xlsx_tool exited with ${result.code}`)
    return new Uint8Array(await readFile(out))
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
