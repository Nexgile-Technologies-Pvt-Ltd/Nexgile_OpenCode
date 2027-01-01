import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCommandLauncher, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { exportDocDocx } from '../export.ts'
import { runOfficeTool } from '../office-tool.ts'
import { exportSheetXlsx } from '../sheet-xlsx.ts'

const FORCED = 'NEXGILE_SANDBOX_REQUIRED'
const before = process.env[FORCED]
const dirs: string[] = []
const folder = () => { const dir = mkdtempSync(join(tmpdir(), 'nx-office-')); dirs.push(dir); return dir }
/** In the place of uv: what the tool would do is not what is looked at here. */
const runtime = { command: process.execPath, argsPrefix: [] }

describe('the tools that make a Word file or a workbook, in a cloud workspace', () => {
  afterEach(() => {
    setCommandLauncher(null)
    if (before === undefined) delete process.env[FORCED]
    else process.env[FORCED] = before
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('do not start where there is no sandbox: what uv starts lies in a folder that commands write', async () => {
    const dir = folder()
    const script = join(dir, 'tool.ts')
    writeFileSync(script, `await Bun.write(${JSON.stringify(join(dir, 'ran'))}, 'x')`)
    process.env[FORCED] = '1'
    const ended = await runOfficeTool(runtime, [script], dir, 10_000)
    expect(ended.code).toBeNull()
    expect(ended.output).toContain('sandbox')
    expect(existsSync(join(dir, 'ran'))).toBe(false)
    await expect(exportDocDocx('# Plan', { script })).rejects.toThrow('sandbox')
    await expect(exportSheetXlsx(JSON.stringify({ sheets: [{ name: 'A', rows: [['1']] }] }), { script })).rejects.toThrow()
    expect(existsSync(join(dir, 'ran'))).toBe(false)
  })

  it('run inside of it, and may write to the folder of this one file alone', async () => {
    const asked: LaunchRequest[] = []
    setCommandLauncher(async (request) => { asked.push(request); return { file: request.command, args: request.args!, env: { ...request.env, FROM: 'the sandbox' } } })
    const dir = folder()
    const script = join(dir, 'tool.ts')
    writeFileSync(script, 'console.log(process.env.FROM, process.argv.at(-1))')
    process.env[FORCED] = '1'
    expect(await runOfficeTool(runtime, [script, 'a'], dir, 10_000)).toEqual({ code: 0, output: 'the sandbox a\n' })
    expect(asked).toMatchObject([{ purpose: 'script', cwd: dir, cwdReadOnly: true, writable: [dir] }])
  })
})
