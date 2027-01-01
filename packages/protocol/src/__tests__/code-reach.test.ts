import { describe, expect, test } from 'bun:test'
import { checkCodeReachRequest, CODE_REACH_LIMITS, CODE_USES_LIMITS, CodeIndexRequestError } from '../index'

const REPOSITORIES = ['acme/app', 'acme/billing']
const refusal = (raw: unknown): string => {
  try {
    checkCodeReachRequest(raw, REPOSITORIES)
    return 'taken'
  } catch (error) {
    if (!(error instanceof CodeIndexRequestError)) throw error
    return error.code
  }
}

describe('codeGraph:reach', () => {
  test('keeps names, lines and files, and nothing else', () => {
    const starts = [{ symbol: 'employees', column: 'salary', match: 'db/pay.sql:3' }, { file: 'src/größe.ts' }, { file: 'src/a.ts', from: 4, to: 4, routine: 'mayRefund' }, { file: 'src/a.ts', from: 9 }]
    expect(checkCodeReachRequest({ repository: 'acme/app', starts }, REPOSITORIES)).toStrictEqual({ repository: 'acme/app', starts })
    expect(checkCodeReachRequest({ repository: 'acme/app', steps: 9, starts: [{ symbol: ' employees ', hidden: [1] }, { file: 'src/a.ts', symbol: 'x' }] }, REPOSITORIES)).toStrictEqual({ repository: 'acme/app', starts: [{ symbol: 'employees' }, { file: 'src/a.ts' }] })
  })

  test('a package from outside, by the names that it is imported with', () => {
    const starts = [{ imports: ['lodash'] }, { imports: ['yaml', 'ruamel.yaml'], inside: '.' }]
    expect(checkCodeReachRequest({ repository: 'acme/app', starts: [{ ...starts[0], symbol: 'x', file: 'y' }, starts[1]] }, REPOSITORIES)).toStrictEqual({ repository: 'acme/app', starts })
    for (const imports of [[], 'lodash', [''], [null], [undefined], [7], ['a\nb'], ['x'.repeat(CODE_USES_LIMITS.symbolChars + 1)], Array.from({ length: CODE_REACH_LIMITS.importNames + 1 }, () => 'x')])
      expect({ imports, code: refusal({ repository: 'acme/app', starts: [{ imports }] }) }).toEqual({ imports, code: 'invalid_argument' } as never)
    expect(refusal({ repository: 'acme/app', starts: [{ imports: ['x'], inside: '.....' }] })).toBe('invalid_argument')
  })

  test('refuses a repository that is not connected, and any value out of its range', () => {
    expect(refusal({ repository: 'acme/other', starts: [{ symbol: 'x' }] })).toBe('unknown_repository')
    const many = (count: number) => Array.from({ length: count }, () => ({ symbol: 'x' }))
    expect(refusal({ repository: 'acme/app', starts: many(CODE_REACH_LIMITS.maxStarts) })).toBe('taken')
    for (const starts of [
      undefined, null, 'employees', {}, [], many(CODE_REACH_LIMITS.maxStarts + 1), [null], ['employees'], [{}], [{ column: 'salary' }],
      [{ symbol: 'x' }, { symbol: '' }], [{ symbol: 'a\nb' }], [{ symbol: 'x'.repeat(CODE_USES_LIMITS.symbolChars + 1) }], [{ symbol: 'x', column: 7 }], [{ symbol: 'x', match: '' }],
      [{ file: '' }], [{ file: 'x'.repeat(CODE_REACH_LIMITS.fileChars + 1) }], [{ file: 'a', from: 0 }], [{ file: 'a', from: 1.5 }], [{ file: 'a', from: '1' }], [{ file: 'a', from: 5, to: 4 }], [{ file: 'a', routine: 'x'.repeat(CODE_REACH_LIMITS.routineChars + 1) }],
    ]) expect({ starts, code: refusal({ repository: 'acme/app', starts }) }).toEqual({ starts, code: 'invalid_argument' } as never)
  })
})
