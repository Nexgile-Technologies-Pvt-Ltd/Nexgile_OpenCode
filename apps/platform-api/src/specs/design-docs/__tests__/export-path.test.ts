/** SPC-09 step 3: the export paths a system design document may have, checked at create and patch time. */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../../http/errors.ts'
import { assertDesignExportPath, designExportPathProblem } from '../export-path.ts'

const roots = { specsRoot: '.nexgile/specs' }

describe('a system design export path', () => {
  test('a relative .md file outside .github/, .git and the specs folder is allowed', () => {
    for (const path of ['.nexgile/steering/design-billing.md', 'docs/design/billing.md', 'billing.md', 'a/b/c/d.md']) expect(designExportPathProblem(path, roots)).toBeNull()
  })

  test("the issue's paths are each 422 path_not_allowed, naming the path and why", () => {
    const cases: Array<[string, string]> = [
      ['.github/workflows/ci.md', 'is under .github/'],
      ['docs/../.github/x.md', 'has an empty, . or .. segment'],
      ['.git/x.md', 'has a .git segment'],
      ['/abs.md', 'starts with /'],
      ['a\\b.md', 'holds a backslash or a control character'],
      ['notes.txt', 'does not name a .md file'],
      ['.nexgile/specs/billing.md', 'is under the specs folder'],
      ['.Nexgile/Specs/billing.md', 'is under the specs folder'],
      ['.nexgile/features/billing.md', 'is under the folder of the features'],
      ['.nexgile/skills/billing/SKILL.md', 'is under the folder of the skills'],
      ['.nexgile/specs/demo/design.md', 'is under the specs folder'],
      ['docs/.md', 'does not name a .md file'],
      [`${'a/'.repeat(200)}x.md`, 'is not 1 to 400 characters'],
      ['.GitHub/x.md', 'is under .github/'],
      // #1116, SEC-013: "docs/dm.\u202Egnp.md" reads as another file in every list
      ['docs/dm.\u202Egnp.md', 'holds a character that makes it read differently'],
      ['docs\u2066/x.md', 'holds a character that makes it read differently'],
    ]
    for (const [path, reason] of cases) {
      expect(designExportPathProblem(path, roots)).toBe(reason)
      let err: unknown
      try {
        assertDesignExportPath(path, roots)
      } catch (e) {
        err = e
      }
      expect(err).toBeInstanceOf(ApiError)
      expect({ code: (err as ApiError).code, details: (err as ApiError).details }).toEqual({ code: 'path_not_allowed', details: { path: path.slice(0, 400), reason } })
    }
  })

  test('the specs folder is the repository’s own', () => {
    expect(designExportPathProblem('.nexgile/specs/x.md', { specsRoot: 'specs' })).toBeNull()
    expect(designExportPathProblem('specs/x.md', { specsRoot: 'specs' })).toBe('is under the specs folder')
  })
})
