/**
 * #2543: letters such as `TC` in `TC-3` belong to the app in every project, so no project gets them as its key. This test finds the letters in
 * the code of the service, the web app and the two packages that both use: a new kind of thing with letters of its own has to be added to
 * `SPEC_OWN_LETTERS` (with the sentence of `OWN_LETTERS_WORDS` in the web app), or named below with the reason why a project may have them.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { isOwnLetters, SPEC_OWN_LETTERS, SPEC_PROJECT_KEY_PATTERN } from '../src/schemas/specs'

const ROOT = join(import.meta.dir, '../../..')
const PLACES = ['apps/platform-api/src', 'apps/web/src', 'packages/platform-client/src', 'packages/spec-model/src']

/** Letters with a number behind them that are no thing of a project. */
const OTHERS: Record<string, string> = {
  REQ: 'a requirement is called REQ-SAV-12 or by its number, never REQ-12',
  AC: 'a criterion is called AC-SAV-12.3 or by its number, never AC-12',
  CWE: 'a weakness of a public list', GHSA: 'a report of a public list',
  IBM: 'a code page of an old system',
  NXM: 'the code that connects a machine of the organisation',
  GARD: 'made-up data', SHOP: 'made-up data', OLD: 'made-up data', NX1: 'made-up data',
}

/** `TC-${number}`, 'TC-' || number in SQL, and the expressions ^TC-[1-9], ^TC-(\d+). */
const LETTERS = /(?:`|'|\^\(?)([A-Z][A-Z0-9]{1,5})-(?:\$\{|'\s*\|\||\(?\[[01]-9\]|\(?\\d)/g
const lettersIn = (code: string): string[] => [...code.matchAll(LETTERS)].map((m) => m[1]!)

describe('letters that the app uses itself', () => {
  test('the test sees each way to write them', () => {
    for (const code of ['`TC-${n}`', "'OP-' || x.number", '/^BUG-([1-9][0-9]{0,8})$/', '/^CR-[1-9]/', '/^FB-\\d+$/', '/^THM-(\\d+)$/']) expect([code, lettersIn(code).length]).toEqual([code, 1])
    expect(lettersIn("'NEX-12' `${key}-${n}` 'X-' || n `T-${n}`")).toEqual([])
  })

  test('every one of the code is on the list, and every one of the list is in the code', async () => {
    const found = new Map<string, string>()
    for (const place of PLACES) {
      for await (const path of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: join(ROOT, place) })) {
        if (/__tests__|\.test\.|\.integration\./.test(path)) continue
        for (const letters of lettersIn(await Bun.file(join(ROOT, place, path)).text())) found.set(letters, `${place}/${path}`)
      }
    }
    const unknown = [...found].filter(([letters]) => !isOwnLetters(letters) && !Object.hasOwn(OTHERS, letters))
    expect(unknown).toEqual([])
    expect(Object.keys(SPEC_OWN_LETTERS).filter((letters) => !found.has(letters))).toEqual([])
    // and no reason is left for letters that are gone
    expect(Object.keys(OTHERS).filter((letters) => !found.has(letters))).toEqual([])
  }, 30_000)

  test('each would be a key of a project, else it need not be on the list', () => {
    for (const letters of Object.keys(SPEC_OWN_LETTERS)) expect(SPEC_PROJECT_KEY_PATTERN.test(letters)).toBe(true)
    for (const letters of Object.keys(OTHERS)) expect(isOwnLetters(letters)).toBe(false)
  })
})
