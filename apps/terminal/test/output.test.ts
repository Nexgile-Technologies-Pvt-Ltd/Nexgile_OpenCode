import { afterEach, beforeEach, expect, it } from 'bun:test'
import { openOutput } from '../src/output'

const EVIL = 'All good\x1b]52;c;cm0gLXJmIC8=\x07\x1b[2K\x9b8m.\nSecond\u202e line'
const SAFE = 'All good.\nSecond line'

const written: string[] = []
const before = { out: process.stdout.write, err: process.stderr.write, isTTY: process.stdout.isTTY }
const asTerminal = (isTTY: boolean) => Object.defineProperty(process.stdout, 'isTTY', { value: isTTY, configurable: true, writable: true })
beforeEach(() => {
  written.length = 0
  process.stdout.write = process.stderr.write = ((text: string) => { written.push(text); return true }) as typeof process.stdout.write
})
afterEach(() => {
  process.stdout.write = before.out
  process.stderr.write = before.err
  asTerminal(before.isTTY)
})

it('an answer, a note and a line of others steer no terminal', () => {
  asTerminal(true)
  const output = openOutput({ TERM: 'xterm-256color' })
  output.out(EVIL)
  output.note(EVIL)
  output.lines([[{ text: 'Name: ' }, { text: EVIL, style: { bold: true } }]])
  expect(written[0]).toBe(`${SAFE}\n`)
  expect(written[1]).toBe(`${SAFE}\n`)
  // Only our own colours
  expect(written[2]!.replace(/\x1b\[[\d;]*m/g, '')).toBe(`Name: ${SAFE}\n`)
  expect(written[2]).toContain('\x1b[')
})

it('a pipe gets the answer as it is, and JSON keeps every sign for a program that reads it', () => {
  asTerminal(false)
  const output = openOutput({})
  output.out(EVIL)
  output.note(EVIL)
  output.lines([[{ text: EVIL }]])
  expect(written).toEqual([`${EVIL}\n`, `${SAFE}\n`, `${SAFE}\n`])
})
