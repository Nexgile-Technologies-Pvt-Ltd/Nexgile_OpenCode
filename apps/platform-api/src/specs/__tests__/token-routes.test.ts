/**
 * A route that takes an API token must not ask `actorOf` (../http.ts) who is calling: that is a person in their browser, and a token was answered 401 there
 * (found with DGN-4 on `specs.features.numbers` and three routes beside it). `readerOf` of ../requirement-sources.ts knows both.
 */
import { expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { join } from 'node:path'

const SPECS = join(import.meta.dir, '..')
const AUTH = new Map(Object.values(ROUTES).map((r) => [r.id as string, r.auth as string]))

/** The routes of `text` that ask `actorOf` themselves, each with who may call it. */
const askingForAPerson = (text: string): Array<[string, string | undefined]> =>
  [...text.matchAll(/^ {4}'([\w.]+)': \{\n([\s\S]*?)^ {4}\},?$/gm)].flatMap(([, id, body]) => (body!.includes('actorOf(ctx)') ? [[id!, AUTH.get(id!)] as [string, string | undefined]] : []))

test('no route of Specs that takes a token asks for a person in their browser', async () => {
  const found: Array<[string, string | undefined]> = []
  for await (const file of new Bun.Glob('**/*.ts').scan(SPECS)) {
    if (file.includes('__tests__')) continue
    found.push(...askingForAPerson(await Bun.file(join(SPECS, file)).text()))
  }
  expect(found.filter(([, auth]) => auth === 'session').length).toBeGreaterThan(100)
  expect(found.filter(([, auth]) => auth === 'session_or_token')).toEqual([])
})
