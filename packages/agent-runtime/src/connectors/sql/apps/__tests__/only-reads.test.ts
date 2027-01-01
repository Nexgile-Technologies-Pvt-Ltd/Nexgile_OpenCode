import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MOST_CALLS } from '../client.ts'

const FOLDER = join(import.meta.dir, '..')
const files = readdirSync(FOLDER).filter((name) => name.endsWith('.ts')).map((name) => ({ name, text: readFileSync(join(FOLDER, name), 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, '') }))

test('no file here knows a method that writes, and every call is a GET', () => {
  expect(files.length).toBeGreaterThan(8)
  for (const { name, text } of files) {
    expect([name, text.match(/['"`](?:POST|PUT|PATCH|DELETE|MERGE|post|put|patch)['"`]/g)]).toEqual([name, null])
    expect([name, text.match(/X-HTTP-Method(?:-Override)?/gi)]).toEqual([name, null])
  }
  expect(files.filter(({ text }) => /\bmethod\s*:/.test(text)).map(({ name }) => name)).toEqual(['client.ts'])
  expect(files.find(({ name }) => name === 'client.ts')!.text.match(/method\s*:\s*'(\w+)'/g)).toEqual(["method: 'GET'"])
})

test('only the client calls anybody, and nobody reaches around it', () => {
  for (const { name, text } of files) {
    if (name !== 'client.ts') expect([name, text.match(/\bfetch\s*\(|new Caller\(|node:https?|XMLHttpRequest|WebSocket/g)]).toEqual([name, null])
  }
})

test('a question may take 20 calls', () => {
  expect(MOST_CALLS).toBe(20)
})
