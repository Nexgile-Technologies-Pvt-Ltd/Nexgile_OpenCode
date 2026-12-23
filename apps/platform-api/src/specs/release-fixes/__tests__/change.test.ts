/** RPO-14: whether a change is on another branch, by what it says: moved lines, other spaces, a changed neighbour, and what looks alike. */
import { describe, expect, test } from 'bun:test'
import { unifiedDiff } from '../../repo-sync/unified-diff.ts'
import { answerOf, answerOfAll, changeKey, fileKeys, keyOf, mayHoldFix, placesOf, sameThere, type ChangedFile, type Place } from '../change.ts'

const bytes = (s: string) => new TextEncoder().encode(s)
const file = (path: string, before: string, after: string): ChangedFile => ({ path, previousPath: null, status: before === '' ? 'added' : 'modified', patch: unifiedDiff(bytes(before), bytes(after))?.patch ?? null })
const change = (before: string, after: string, path = 'src/session.ts') => placesOf([file(path, before, after)])
/** The answer for the whole change, asked of `main`. */
const on = (places: readonly Place[], main: string | null) => answerOfAll(places.map((p) => answerOf(p, main === null ? null : fileKeys(main))))

const SESSION = `import { clock } from './clock.ts'

/** How long a person stays signed in. */
const SESSION_DAYS = 3

export function expiresAt(from: number): number {
  const day = 24 * 60 * 60 * 1000
  return from + SESSION_DAYS * day
}

export function isExpired(at: number): boolean {
  if (at === 0) {
    return false
  }
  return clock.now() > at
}
`
const FIXED = SESSION.replace('SESSION_DAYS = 3', 'SESSION_DAYS = 5')

describe('a line that was changed', () => {
  const fix = change(SESSION, FIXED)

  test('is one place, with the line it is on and the lines around it, as hashes', () => {
    expect(fix).toHaveLength(1)
    expect(fix[0]).toMatchObject({ path: 'src/session.ts', line: 4, gone: [keyOf('const SESSION_DAYS = 3')], came: [keyOf('const SESSION_DAYS = 5')], before: [keyOf("import { clock } from './clock.ts'"), keyOf('/** How long a person stays signed in. */')] })
    expect(JSON.stringify(fix)).not.toContain('SESSION')
  })
  test('is missing where the old line still is, and there where the new one is', () => {
    expect(on(fix, SESSION)).toBe('missing')
    expect(on(fix, FIXED)).toBe('there')
  })
  test('moved to another part of the file, with other spaces, it is there', () => {
    const moved = `${SESSION.replace(/^.*SESSION_DAYS = 3\n/m, '')}\n\nconst   SESSION_DAYS=5\n`
    expect(on(fix, moved)).toBe('there')
    expect(on(fix, FIXED.replaceAll('\n', '\r\n').replaceAll('  ', '\t'))).toBe('there')
  })
  test('with a changed neighbour it is there, and missing in the same way', () => {
    const neighbour = (s: string) => s.replace('/** How long a person stays signed in. */', '/** Days until somebody signs in again. */').replace("import { clock } from './clock.ts'", "import { clock } from '../time/clock.ts'")
    expect(on(fix, neighbour(FIXED))).toBe('there')
    expect(on(fix, neighbour(SESSION))).toBe('missing')
  })
  test('that main changed in another way, or that is gone with its file, cannot be told', () => {
    expect(on(fix, SESSION.replace('SESSION_DAYS = 3', 'SESSION_DAYS = Number(process.env.SESSION_DAYS)'))).toBe('unclear')
    expect(on(fix, 'export const nothing = true\n')).toBe('unclear')
    expect(on(fix, null)).toBe('unclear')
  })
})

describe('words that are in the file more than once', () => {
  const RATES = `export function domestic(order: Order) {
  if (order.total > 100) {
    return null
  }
  return RATES.domestic
}

export function abroad(order: Order) {
  if (order.total > 100) {
    return null
  }
  return RATES.abroad
}
`
  const fixed = RATES.replace('return null\n  }\n  return RATES.abroad', 'return 0\n  }\n  return RATES.abroad')

  test('the lines around the place decide', () => {
    const fix = change(RATES, fixed)
    expect(fix).toHaveLength(1)
    expect(on(fix, RATES)).toBe('missing')
    expect(on(fix, fixed)).toBe('there')
    // the other function got it, and this one did not
    expect(on(fix, RATES.replace('return null\n  }\n  return RATES.domestic', 'return 0\n  }\n  return RATES.domestic'))).toBe('missing')
  })
  test('a short line alone says nothing', () => {
    const fix = change('a\nreturn null\nb\n', 'a\nreturn 0\nb\n')
    expect(on(fix, 'x\nreturn 0\ny\n')).toBe('unclear')
    expect(on(fix, 'x\nreturn null\ny\n')).toBe('unclear')
  })
})

describe('lines that were added', () => {
  const guard = SESSION.replace('  return clock.now() > at', "  if (at > MAX_SESSION) throw new RangeError('The session is too long')\n  audit('session.checked', { at })\n  return clock.now() > at")

  test('are there in one piece, or missing where the lines around them are', () => {
    const fix = change(SESSION, guard)
    expect(on(fix, SESSION)).toBe('missing')
    expect(on(fix, guard)).toBe('there')
    expect(on(fix, SESSION.replace('return false', 'return !strict'))).toBe('missing')
  })
  test('of which main has some cannot be told', () => {
    expect(on(change(SESSION, guard), guard.replace(/^.*audit\(.*\n/m, ''))).toBe('unclear')
  })
  test('between short lines are missing where these stand together', () => {
    const fix = change('do {\n  i++\n  j++\n}\n', 'do {\n  i++\n  if (i > limitOfTheLoop) break\n  j++\n}\n')
    expect(on(fix, 'do {\n  i++\n  j++\n}\n')).toBe('missing')
    expect(on(fix, 'for (;;) {\n  k++\n}\n')).toBe('unclear')
  })
  test('of five lines or more may differ in one, as an adapted fix does', () => {
    const lines = ['const first = readTheFirst(input)', 'const second = readTheSecond(input)', 'check(first, second)', 'store.write(first)', 'store.write(second)']
    const fix = change('start()\nstop()\n', `start()\n${lines.join('\n')}\nstop()\n`)
    expect(on(fix, `start()\n${lines.join('\n').replace('check(first, second)', 'checkBoth({ first, second })')}\nstop()\n`)).toBe('there')
    expect(on(fix, `start()\n${lines.slice(0, 2).join('\n')}\nstop()\n`)).toBe('unclear')
  })
})

describe('lines that were taken away', () => {
  const without = SESSION.replace('  if (at === 0) {\n    return false\n  }\n', '')
  const fix = change(SESSION, without)

  test('are missing while they are still there', () => {
    expect(on(fix, SESSION)).toBe('missing')
    expect(on(fix, without)).toBe('there')
    expect(on(fix, 'export const other = 1\n')).toBe('there')
  })
})

describe('whole files', () => {
  test('a new file is missing until main has it, whatever else is in it there', () => {
    const fix = placesOf([file('src/limit.ts', '', 'export const LIMIT_PER_MINUTE = 120\n')])
    expect(on(fix, null)).toBe('missing')
    expect(on(fix, '// how many\nexport const LIMIT_PER_MINUTE = 120\nexport const BURST = 5\n')).toBe('there')
    expect(on(fix, 'export const LIMIT_PER_MINUTE = 60\n')).toBe('missing')
  })
  test('a file that was taken away is missing while main has it', () => {
    const [gone] = placesOf([{ path: 'src/old.ts', previousPath: null, status: 'removed', patch: null }])
    expect(answerOf(gone!, null)).toBe('there')
    expect(answerOf(gone!, fileKeys('anything'))).toBe('missing')
  })
  test('without a diff the files themselves are compared', () => {
    const [big] = placesOf([{ path: 'src/table.sql', previousPath: null, status: 'modified', patch: null }])
    expect(big).toMatchObject({ line: null, blob: null })
    const place = { ...big!, blob: 'a'.repeat(40) }
    expect(answerOf(place, null, 'a'.repeat(40))).toBe('there')
    expect(answerOf(place, null, 'b'.repeat(40))).toBe('unclear')
    expect(answerOf(place, null, null)).toBe('unclear')
    // a file that only has another name is no change of its text
    expect(placesOf([{ path: 'src/b.ts', previousPath: 'src/a.ts', status: 'renamed', patch: null }])).toEqual([])
  })
})

describe('what is no fix', () => {
  test('tests, texts, lock files, copied and generated files, pictures', () => {
    for (const path of ['src/session.test.ts', 'CHANGELOG.md', 'docs/guide.md', 'bun.lock', 'node_modules/a/index.js', 'web/app.min.js', 'logo.png']) expect([path, mayHoldFix(path)]).toEqual([path, false])
    for (const path of ['src/session.ts', 'config/limits.yaml', 'package.json', 'db/001.sql', 'Dockerfile', 'web/page.html']) expect([path, mayHoldFix(path)]).toEqual([path, true])
  })
  test("a release's own version number, but any other number", () => {
    expect(change('{\n  "name": "shop",\n  "version": "5.0.3"\n}\n', '{\n  "name": "shop",\n  "version": "5.0.4"\n}\n', 'package.json')).toEqual([])
    expect(change('<version>5.0.3-SNAPSHOT</version>\n', '<version>5.0.4</version>\n', 'pom.xml')).toEqual([])
    expect(change('5.0.3\n', '5.0.4\n', 'config/version.json')).toEqual([])
    expect(change('timeout: 1.5\n', 'timeout: 2.5\n', 'config/limits.yaml')).toHaveLength(1)
    expect(change('  "left-pad": "1.0.1"\n', '  "left-pad": "1.0.2"\n', 'package.json')).toHaveLength(1)
  })
  test('spaces, line breaks and brackets alone', () => {
    expect(change('if (a) {\n  b()\n}\n', 'if (a)\n{\n\tb()\n}\n')).toEqual([])
  })
})

describe('what a change is known by', () => {
  test('the same on another branch, at another line and with other neighbours; not another change', () => {
    const release4 = `// release 4\n// has more lines\n${SESSION}`
    const key = changeKey(change(SESSION, FIXED))
    expect(changeKey(change(release4, release4.replace('SESSION_DAYS = 3', 'SESSION_DAYS = 5')))).toBe(key)
    expect(changeKey(change(SESSION, SESSION.replace('SESSION_DAYS = 3', 'SESSION_DAYS = 7')))).not.toBe(key)
    expect(changeKey(change(FIXED, SESSION))).not.toBe(key)
  })
})

test('two changes in one hunk are two places, and one that main has not makes the whole missing', () => {
  const both = FIXED.replace('return false', 'return strictMode === false')
  const fix = change(SESSION, both)
  expect(fix.map((p) => p.line)).toEqual([4, 13])
  expect(fix.map((p) => answerOf(p, fileKeys(FIXED)))).toEqual(['there', 'missing'])
  expect(on(fix, FIXED)).toBe('missing')
  expect(on(fix, both)).toBe('there')
})

test('a file with many equal lines is compared in a moment', () => {
  const rows = Array.from({ length: 40_000 }, () => '  the same line of a table,').join('\n')
  const lines = Array.from({ length: 200 }, (_, i) => (i % 2 ? '  the same line of a table,' : `  a line of its own ${i},`)).join('\n')
  const at = performance.now()
  expect(on(change('start\n', `start\n${lines}\n`), rows)).toBe('unclear')
  expect(performance.now() - at).toBeLessThan(3_000)
})

describe('a fix that a later commit changed again', () => {
  const [fix] = change(SESSION, FIXED)
  const same = (release: string | null, main: string | null, place: Place = fix!) => sameThere(place, release === null ? null : fileKeys(release), main === null ? null : fileKeys(main))
  const last = SESSION.replace('SESSION_DAYS = 3', 'SESSION_DAYS = 7')

  test('is on main when main has its last form, whatever else is different in the file', () => {
    expect(on([fix!], last)).toBe('unclear')
    expect(same(last, last)).toBe(true)
    expect(same(last, `${last}\nexport const more = true\n`)).toBe(true)
    expect(same(last, `export const more = true\n${last}`)).toBe(true)
  })
  test('is not while main has other words there, or when the place cannot be found in both', () => {
    expect(same(last, `${SESSION}\nexport const more = true\n`)).toBe(false)
    expect(same(last, 'export const more = true\n')).toBe(false)
    expect(same(last, `${last}\n${last}`)).toBe(false)
    expect(same(null, last)).toBe(false)
    expect(same(last, null)).toBe(false)
  })
  test('of a whole file is said by the file alone', () => {
    const [gone] = placesOf([{ path: 'src/old.ts', previousPath: null, status: 'removed', patch: null }])
    expect(same(last, last, gone!)).toBe(false)
  })
})
