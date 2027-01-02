import { expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTerminal } from '../terminal.ts'
import { ENV, SOUND } from './sound-settings.ts'

/** Deletes the screen, colours, goes back to the beginning of the line, rings, turns the direction around, and is not seen at all. */
const SIGNS = '\u001b[2J\u001b[32m\r\u0007\u202e\u200b\u{e0041}'

test('signs that change what a terminal shows are written out, and every other text stays as it is', () => {
  expect(onTerminal(`Orders${SIGNS}ok`)).toBe(String.raw`Orders\u001b[2J\u001b[32m\u000d\u0007\u202e\u200b\udb40\udc41ok`)
  for (const text of ['', 'Two lines\n\tand a tab', 'Größe 5 m², 東京, שלום, سلام, می\u200cخواهم, 👩🏽‍💻 🏴󠁧󠁢󠁳󠁣󠁴󠁿', String.raw`C:\users\u001b`]) expect(onTerminal(text)).toBe(text)
})

test('an object that a command prints for a program is the same one', () => {
  const line = { title: `Orders${SIGNS}`, more: [`a\nb${SIGNS}`, '👩🏽‍💻'] }
  const printed = onTerminal(JSON.stringify(line))
  expect(printed).not.toMatch(/[\u001b\r\u0007\u202e\u200b]/)
  expect(JSON.parse(printed)).toEqual(line)
})

test('the program prints that way on both outputs', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-terminal-'))
  // Windows takes no name with a sign of control in it
  const path = join(folder, process.platform === 'win32' ? `runtime${SIGNS.replaceAll(/[\u0000-\u001f]/g, '')}.yaml` : `runtime${SIGNS}.yaml`)
  writeFileSync(path, SOUND)
  const run = async (...args: string[]) => {
    const child = Bun.spawn(['bun', join(import.meta.dir, '../main.ts'), ...args], { cwd: folder, env: { PATH: process.env.PATH, ...ENV }, stdout: 'pipe', stderr: 'pipe' })
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    return { code: await child.exited, out, err }
  }
  const good = await run('check', '--settings', path)
  const wrong = await run('check', '--settings', `${path}.gone`)
  expect([good.code, good.err, wrong.code, wrong.out]).toEqual([0, '', 2, ''])
  expect(good.out).toStartWith(`${onTerminal(path)}: every setting can be read.`)
  expect(wrong.err).toContain(onTerminal(`${path}.gone`))
  for (const text of [good.out, wrong.err]) expect(text).not.toMatch(/[\u001b\r\u0007\u202e\u200b]/)
}, 60_000)
