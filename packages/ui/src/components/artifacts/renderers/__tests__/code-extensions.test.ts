import { describe, expect, it } from 'bun:test'
import { codeFileExtension, codeFileName } from '../code-extensions'

describe('codeFileExtension (ART-17)', () => {
  it('maps the languages people ask for to their extension', () => {
    const cases: Array<[string, string]> = [
      ['bash', 'sh'], ['shell', 'sh'], ['zsh', 'zsh'], ['powershell', 'ps1'],
      ['python', 'py'], ['typescript', 'ts'], ['tsx', 'tsx'], ['javascript', 'js'],
      ['go', 'go'], ['rust', 'rs'], ['java', 'java'], ['kotlin', 'kt'], ['c#', 'cs'], ['csharp', 'cs'],
      ['cpp', 'cpp'], ['c++', 'cpp'], ['ruby', 'rb'], ['php', 'php'], ['swift', 'swift'],
      ['sql', 'sql'], ['yaml', 'yaml'], ['yml', 'yaml'], ['json', 'json'], ['toml', 'toml'],
      ['html', 'html'], ['css', 'css'], ['markdown', 'md'], ['terraform', 'tf'],
    ]
    for (const [language, extension] of cases) expect(codeFileExtension(language), language).toBe(extension)
  })

  it('reads case, spaces and an extension written as the language', () => {
    expect(codeFileExtension(' Python ')).toBe('py')
    expect(codeFileExtension('.ts')).toBe('ts')
    expect(codeFileExtension('PY')).toBe('py')
  })

  it('saves anything unknown, or no language, as text', () => {
    expect(codeFileExtension('klingon')).toBe('txt')
    expect(codeFileExtension('')).toBe('txt')
    expect(codeFileExtension(undefined)).toBe('txt')
    expect(codeFileExtension(null)).toBe('txt')
  })
})

describe('codeFileName', () => {
  it('names the file after the artifact, with its extension', () => {
    expect(codeFileName('Backup script', 'bash')).toBe('backup-script.sh')
    expect(codeFileName('  Résumé parser! ', 'python')).toBe('résumé-parser.py')
    expect(codeFileName('***', 'go')).toBe('code.go')
  })

  it('keeps a Dockerfile a Dockerfile', () => {
    expect(codeFileName('Web image', 'dockerfile')).toBe('Dockerfile')
  })
})
