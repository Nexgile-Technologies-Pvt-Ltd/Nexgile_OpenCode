/** SCN-7: the fingerprints for an outside service, against what the reference program of the format (scanoss.py 1.x, `winnowing.py`) makes of the same text. */
import { describe, expect, it } from 'bun:test'
import { wfpOf } from '../wfp.ts'

const TEXT = `export function throttle(fn, wait, opts) {
  let last = 0, timer = null
  const trailing = !(opts && opts.trailing === false)
  return function throttled(...args) {
    const now = Date.now()
    const left = wait - (now - last)
    if (left <= 0 || left > wait) {
      if (timer) { clearTimeout(timer); timer = null }
      last = now
      return fn.apply(this, args)
    }
    // Größe_und ^Maß zählen nicht: [A-Z] \`\${x}\`
    if (!timer && trailing) timer = setTimeout(() => later(this, args), left)
  }
}
`

describe('the format WFP', () => {
  it('is what the reference makes', () => {
    expect(wfpOf('1.ts', TEXT)).toBe('file=27559e38d1e05563f2eb86edc4de831a,514,1.ts\n4=3ef8dd73\n5=99944f50\n6=03035ffa\n8=0e5f26b5\n13=80d97f68,c2b516a9\n')
  })

  it('holds no word of the code', () => {
    const made = wfpOf('1.ts', TEXT.repeat(5))
    expect(made.split('\n').slice(1, -1).every((line) => /^\d+=[0-9a-f]{8}(?:,[0-9a-f]{8})*$/.test(line))).toBe(true)
    expect(made).not.toMatch(/throttle|wait|timer/)
  })

  it('a short file, and one with very long lines, is only named', () => {
    expect(wfpOf('2.js', 'let a = 1\n')).toMatch(/^file=[0-9a-f]{32},10,2\.js\n$/)
    expect(wfpOf('3.js', 'x = 1;'.repeat(400)).split('\n')).toHaveLength(2)
    expect(wfpOf('4.js', '')).toMatch(/,0,4\.js\n$/)
  })
})
