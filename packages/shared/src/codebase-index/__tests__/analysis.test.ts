import { describe, expect, it } from 'bun:test'
import { chunkLines, CHUNK_MAX_LINES } from '../chunker.ts'
import { extractSymbols } from '../symbols.ts'
import { pathTerms, queryIdentifiers, queryTerms, splitIdentifier, stem, tokenize } from '../tokenize.ts'
import { isIndexableFileName } from '../walker.ts'

// KR-51 (#codebase): the pieces of the local index — tokenizer, symbol extraction, chunking.

describe('tokenize', () => {
  it('indexes identifiers whole and by their parts', () => {
    expect(splitIdentifier('parseHTTPResponse_v2')).toEqual(['parse', 'HTTP', 'Response', 'v2'])
    const terms = tokenize('const resolveFileMentions = parse_user_input()')
    expect(terms).toContain('resolvefilemention')
    expect(terms).toContain('resolve')
    expect(terms).toContain('file')
    expect(terms).toContain('mention')
    expect(terms).toContain('parse_user_input')
    expect(terms).toContain('input')
    // Keywords and stopwords are dropped
    expect(terms).not.toContain('const')
  })

  it('stems plurals so questions meet code', () => {
    expect(stem('mentions')).toBe('mention')
    expect(stem('entries')).toBe('entry')
    expect(stem('class')).toBe('class')
    expect(queryTerms('Where do we parse the mentions?')).toEqual(['parse', 'mention'])
  })

  it('finds code-like identifiers in a question', () => {
    expect(queryIdentifiers('why does resolveFileMentions drop folder_paths in MyClass?')).toEqual(['resolvefilementions', 'folder_paths', 'myclass'])
  })

  it('splits paths into terms', () => {
    expect(pathTerms('src/mentions/resolveFile.ts')).toEqual(expect.arrayContaining(['src', 'mention', 'resolvefile', 'resolve', 'file']))
  })
})

describe('extractSymbols', () => {
  it('finds TypeScript definitions', () => {
    const lines = [
      'export async function loadConfig(path: string) {',
      '}',
      'export class SessionStore extends Base {',
      '  async save(session: Session): Promise<void> {',
      '    if (x) {',
      '  }',
      '}',
      'interface Options {}',
      'export type Mode = "a" | "b"',
      'export const handler = async (req) => {',
      'export enum Color { Red }',
      'export const LIMITS = { max: 1 }',
    ]
    const symbols = extractSymbols('src/store.ts', lines)
    expect(symbols.map(s => `${s.kind}:${s.name}:${s.line}`)).toEqual([
      'function:loadConfig:1',
      'class:SessionStore:3',
      'method:save:4',
      'interface:Options:8',
      'type:Mode:9',
      'function:handler:10',
      'enum:Color:11',
      'variable:LIMITS:12',
    ])
  })

  it('finds Python, Go and Rust definitions', () => {
    expect(extractSymbols('a.py', ['class Indexer:', '    async def build(self):', 'def main():']).map(s => s.name)).toEqual(['Indexer', 'build', 'main'])
    expect(extractSymbols('a.go', ['func (s *Server) Start() error {', 'type Config struct {', 'func main() {']).map(s => `${s.kind}:${s.name}`)).toEqual(['function:Start', 'class:Config', 'function:main'])
    expect(extractSymbols('a.rs', ['pub fn parse(input: &str) -> Ast {', 'pub struct Ast {', 'impl Display for Ast {']).map(s => s.name)).toEqual(['parse', 'Ast', 'Ast'])
  })

  it('takes Markdown headings but not code fences', () => {
    const symbols = extractSymbols('README.md', ['# Setup', '```sh', '# not a heading', '```', '## Usage'])
    expect(symbols.map(s => s.name)).toEqual(['Setup', 'Usage'])
  })

  it('returns nothing for unknown languages', () => {
    expect(extractSymbols('notes.txt', ['function foo() {}'])).toEqual([])
  })
})

describe('chunkLines', () => {
  it('keeps a small file whole', () => {
    expect(chunkLines(30, [{ name: 'a', kind: 'function', line: 1 }])).toEqual([{ start: 1, end: 30 }])
  })

  it('starts chunks at definitions and splits long ones', () => {
    const symbols = [
      { name: 'a', kind: 'function' as const, line: 5 },
      { name: 'b', kind: 'function' as const, line: 40 },
      { name: 'c', kind: 'function' as const, line: 60 },
    ]
    const chunks = chunkLines(260, symbols)
    // Short preamble joins the first definition; every chunk is within bounds and they tile the file
    expect(chunks[0]).toEqual({ start: 1, end: 39 })
    expect(chunks[1]).toEqual({ start: 40, end: 59 })
    expect(chunks[2]!.start).toBe(60)
    for (const chunk of chunks) expect(chunk.end - chunk.start + 1).toBeLessThanOrEqual(CHUNK_MAX_LINES)
    for (let i = 1; i < chunks.length; i++) expect(chunks[i]!.start).toBe(chunks[i - 1]!.end + 1)
    expect(chunks[chunks.length - 1]!.end).toBe(260)
  })
})

describe('isIndexableFileName', () => {
  it('keeps source and docs, skips binaries, lock files and minified bundles', () => {
    expect(isIndexableFileName('src/a.ts')).toBe(true)
    expect(isIndexableFileName('Dockerfile')).toBe(true)
    expect(isIndexableFileName('docs/README.md')).toBe(true)
    expect(isIndexableFileName('logo.png')).toBe(false)
    expect(isIndexableFileName('package-lock.json')).toBe(false)
    expect(isIndexableFileName('dist/app.min.js')).toBe(false)
  })
})
