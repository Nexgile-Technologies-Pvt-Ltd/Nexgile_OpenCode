import { describe, expect, test } from 'bun:test'
import { LOOP_CALL } from '../bridge'
import { pageWithLoopCalls, withLoopCalls } from '../loops'

/** Runs the script with a call that counts, and stops it after so many. */
function run(code: string, most = 1000): { calls: number; result: unknown } {
  let calls = 0
  const loop = () => {
    if (++calls > most) throw new Error('stopped')
  }
  try {
    return { result: new Function(LOOP_CALL, withLoopCalls(code))(loop), calls }
  } catch (error) {
    return { result: (error as Error).message, calls }
  }
}

describe('a call in each loop of a script (KNW-5)', () => {
  test('every kind of loop makes it, with and without braces, and the script does what it did', () => {
    // a `return` stands in a function only, as in the scripts of a page
    const inFunction = (body: string) => run(`return (function () { ${body} })()`.replace(/^return /, 'const r = ') + '; globalThis.__r = r')
    const cases: ReadonlyArray<readonly [string, unknown, number]> = [
      ['let s = 0; for (let i = 0; i < 5; i++) s += i; return s', 10, 5],
      ['let s = 0; for (let i = 0; i < 5; i++) { s += i } return s', 10, 5],
      ['let s = ""; for (const k in { a: 1, b: 2 }) s += k; return s', 'ab', 2],
      ['let s = 0; for (const n of [1, 2, 3]) if (n > 1) s += n; else s -= n; return s', 4, 3],
      ['let n = 3; while (n) n--\n return n', 0, 3],
      ['let n = 0; do n++; while (n < 4) return n', 4, 4],
      ['let n = 0; for (; n < 3; n++); return n', 3, 3],
      ['let s = 0; for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) s++; return s', 6, 8],
      ['let s = 0; out: for (;;) { while (true) { if (++s > 2) break out; continue out } } return s', 3, 6],
      ['const f = () => { let n = 0; while (n < 2) n++; return n }; return [f(), f()].join()', '2,2', 4],
      ['if (1) for (let i = 0; i < 1; i++) void i; else return 1; return 2', 2, 1],
      ['class A { m() { let n = 0; do { n++ } while (n < 2); return n } } return new A().m()', 2, 2],
    ]
    for (const [body, result, calls] of cases) {
      const done = inFunction(body)
      expect((globalThis as { __r?: unknown }).__r, body).toEqual(result)
      expect(done.calls, body).toBe(calls)
    }
  })

  test('a loop without an end is ended, also one that catches what is thrown in it', () => {
    for (const code of ['for (;;) {}', 'for (;;);', 'while (true) { try { while (true) {} } catch {} }', 'do {} while (1)']) {
      expect(run(code).result, code).toBe('stopped')
    }
  })

  test('what has no loop, or cannot be read, stays as it is', () => {
    for (const code of ['const a = 1', '"for (;;) {}"', 'for (;;', '// while', 'const f = `for (;;) {}`']) expect(withLoopCalls(code)).toBe(code)
    expect(withLoopCalls('import a from "b"; for (;;) a()')).toBe('import a from "b"; for (;;) a()')
    expect(withLoopCalls('import a from "b"; for (;;) a()', true)).toContain(LOOP_CALL)
  })
})

describe('a page with it', () => {
  const call = `${LOOP_CALL}();`

  test('only its scripts change, whatever their tag looks like', () => {
    for (const tag of ['<script>', '<SCRIPT >', '<script type="text/javascript">', "<script type='module' async>", '<script data-of="a > b">', '<script type=module>', '<script\n>']) {
      expect(pageWithLoopCalls(`<p>for (;;) {}</p>${tag}for (;;) {}</script><p>while (1) {}</p>`)).toBe(`<p>for (;;) {}</p>${tag}for (;;) {${call}}</script><p>while (1) {}</p>`)
    }
    const others = '<script type="application/json">{"a":"for (;;) {}"}</script><script type="text/template">for (;;) {}</script><scripts>for (;;) {}</scripts>'
    expect(pageWithLoopCalls(others)).toBe(others)
  })

  test('two scripts, one that is not ended, and none', () => {
    expect(pageWithLoopCalls('<script>for (;;) {}</script>İ<b>x</b><script>while (1) {}</script>')).toBe(`<script>for (;;) {${call}}</script>İ<b>x</b><script>while (1) {${call}}</script>`)
    for (const html of ['<script>for (;;) {}', '<script', '<script a="', '', '<p>Größe 📦</p>']) expect(pageWithLoopCalls(html)).toBe(html)
  })

  test('two million characters made to be slow to read are read at once', () => {
    const began = performance.now()
    for (const part of ['<script', '<script>', '<script a="', '</script>', '<script></script>', '<script "']) pageWithLoopCalls(part.repeat(Math.floor(2_000_000 / part.length)))
    expect(performance.now() - began).toBeLessThan(5000)
  })
})
