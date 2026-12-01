import { describe, expect, it } from 'bun:test'
import { codeHighlighter, contrastRatio, readableTokenColor, shikiLanguageOf, splitCodeLines, tokenizeChunks } from '../code-tokens'

describe('splitCodeLines', () => {
  it('drops the empty line a final newline would make, and reads CRLF', () => {
    expect(splitCodeLines('a\nb\n')).toEqual(['a', 'b'])
    expect(splitCodeLines('a\r\nb')).toEqual(['a', 'b'])
    expect(splitCodeLines('')).toEqual([''])
    expect(splitCodeLines('a\n\n')).toEqual(['a', ''])
  })
})

describe('shikiLanguageOf', () => {
  it('keeps names and aliases Shiki knows, else plain text', () => {
    expect(shikiLanguageOf('bash')).toBe('bash')
    expect(shikiLanguageOf('TypeScript')).toBe('typescript')
    expect(shikiLanguageOf('py')).toBe('py')
    expect(shikiLanguageOf('c#')).toBe('csharp')
    expect(shikiLanguageOf('klingon')).toBe('text')
    expect(shikiLanguageOf(undefined)).toBe('text')
  })
})

describe('tokenizeChunks (ART-17)', () => {
  // A block comment that opens in one chunk and closes in the next: grammar state carries over.
  const source = [
    'const a = 1',
    '/* starts here',
    ...Array.from({ length: 60 }, (_, i) => `   comment line ${i}`),
    '*/',
    'const b = "two"',
  ]

  it('gives the same colours chunk by chunk as in one pass', async () => {
    const hl = await codeHighlighter('typescript')
    const whole = hl.codeToTokensBase(source.join('\n'), { lang: 'typescript', theme: 'github-light' })
    const chunks: Array<Array<Array<{ content: string; color?: string }>>> = []
    await tokenizeChunks(hl, source, { lang: 'typescript', theme: 'github-light', chunkLines: 50, onChunk: (i, tokens) => { chunks[i] = tokens } })
    expect(chunks).toHaveLength(2)
    const joined = chunks.flat()
    expect(joined.map(line => line.map(t => [t.content, t.color]))).toEqual(whole.map(line => line.map(t => [t.content, t.color])))
  })

  it('keeps the chunks of a 2,000-line file under 50 ms once the grammar is loaded', async () => {
    const hl = await codeHighlighter('typescript')
    const lines = Array.from({ length: 2000 }, (_, i) => `export function f${i}(x: number): string { return \`value \${x * ${i}}\` } // line ${i}`)
    // The grammar's first use compiles its patterns (once per language, at open): measure after it.
    hl.codeToTokensBase(lines.slice(0, 20).join('\n'), { lang: 'typescript', theme: 'github-dark' })
    Bun.gc(true)
    const times: number[] = []
    let last = performance.now()
    await tokenizeChunks(hl, lines, {
      lang: 'typescript',
      theme: 'github-dark',
      onChunk: () => { times.push(performance.now() - last) },
      yieldBetween: async () => { last = performance.now() },
    })
    expect(times).toHaveLength(100)
    // A pause of the runtime (a garbage collection in the whole suite's process, a busy shared runner) can land in
    // any chunk: on the macOS runner one or two of the 100 took 145 ms where the others took about 6 ms (DSK-12).
    // So: the typical chunk is short, and only a few are not.
    const sorted = [...times].sort((a, b) => a - b)
    expect(sorted[50]!, 'the median chunk').toBeLessThan(20)
    const slow = times.filter(ms => ms >= 50)
    expect(slow.length, `chunks of 50 ms or more: ${slow.map(Math.round).join(', ')}`).toBeLessThanOrEqual(5)
  })

  it('stops when told to', async () => {
    const hl = await codeHighlighter('text')
    const controller = new AbortController()
    let count = 0
    await tokenizeChunks(hl, Array.from({ length: 200 }, () => 'x'), {
      lang: 'text', theme: 'github-light', signal: controller.signal,
      onChunk: () => { if (++count === 2) controller.abort() },
    })
    expect(count).toBe(2)
  })
})

describe('readableTokenColor (accessibility)', () => {
  it('keeps a colour that already reads at 4.5:1', () => {
    expect(readableTokenColor('#24292e', '#ffffff')).toBe('#24292e')
  })

  it('darkens on a light page and lightens on a dark one until it reads', () => {
    const light = readableTokenColor('#d73a49', '#fcfdfe')
    expect(light).not.toBe('#d73a49')
    expect(contrastRatio(hex(light), hex('#fcfdfe'))).toBeGreaterThanOrEqual(4.5)
    const dark = readableTokenColor('#6a737d', 'rgb(13, 14, 16)')
    expect(contrastRatio(hex(dark), [13, 14, 16])).toBeGreaterThanOrEqual(4.5)
  })

  it('leaves colours it cannot read alone', () => {
    expect(readableTokenColor('var(--x)', '#fff')).toBe('var(--x)')
  })
})

function hex(color: string): [number, number, number] {
  const h = color.replace('#', '')
  return [0, 2, 4].map(i => Number.parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
}

describe('codeChunkHtml', () => {
  it('escapes the source, numbers the lines and merges same-colour tokens', async () => {
    const { codeChunkHtml } = await import('../CodeArtifactRenderer')
    const tokens = [[
      { content: 'if', color: '#d73a49', offset: 0 },
      { content: ' ', color: '#24292e', offset: 2 },
      { content: 'a', color: '#24292e', offset: 3 },
      { content: ' <b>&"x"', color: '#032f62', offset: 4 },
    ], undefined] as never
    const html = codeChunkHtml(['if a <b>&"x"', ''], 20, tokens, '#ffffff')
    expect(html).toContain('aria-hidden="true">21</span>')
    expect(html).toContain('aria-hidden="true">22</span>')
    expect(html).toContain('&lt;b&gt;&amp;&quot;x&quot;')
    expect(html).not.toContain('<b>')
    // ' ' and 'a' share one span
    expect(html).toContain('<span style="color:#24292e"> a</span>')
    // An empty line keeps its height
    expect(html).toContain('<span class="artifact-code-text">​</span>')
  })
})
