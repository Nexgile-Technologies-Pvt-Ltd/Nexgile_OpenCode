import { beforeAll, describe, expect, it, mock } from 'bun:test'

// the worker '?url' import is Vite's, with no module behind it under bun test
mock.module('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }))
mock.module('../../dictation/capture-worklet.js?url&no-inline', () => ({ default: '' }))
// the real pdfjs-dist cannot load under bun test (it builds a DOMMatrix when it loads)
mock.module('pdfjs-dist', () => ({ GlobalWorkerOptions: { workerSrc: '' }, getDocument: () => ({}) }))
// the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob)
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))

let SkillEditAction: typeof import('./SkillEditAction').SkillEditAction
beforeAll(async () => {
  SkillEditAction = (await import('./SkillEditAction')).SkillEditAction
})

describe('Edit on the page of a skill', () => {
  const edit = (source: 'builtin' | 'org' | 'workspace' | 'project' | 'global') => SkillEditAction({ skill: { source, path: '/w/skills/late-form' }, part: 'skill-instructions' })

  it('is there for a skill one can change', () => {
    for (const source of ['workspace', 'project', 'global'] as const) expect(edit(source)).not.toBeNull()
  })

  it('is not there for one that is read only', () => {
    for (const source of ['builtin', 'org'] as const) expect(edit(source)).toBeNull()
  })
})
