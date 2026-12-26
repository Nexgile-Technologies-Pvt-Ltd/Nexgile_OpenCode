/** Which skills have the time and cost of a workflow. The caps of a turn that runs one are tested with the turns (`turns.integration.ts`). */
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { WORKFLOW_SKILL_SOURCES } from '../workflow-caps.ts'

const BUILTIN = join(import.meta.dir, '../../../../../../packages/spec-model/src/skills/builtin')

describe('the skills with the time of a workflow', () => {
  test('are built-in skills that exist', () => {
    const missing = Object.keys(WORKFLOW_SKILL_SOURCES).filter((source) => !existsSync(join(BUILTIN, `${source.replace('builtin/', '')}.md`)))
    expect(missing).toEqual([])
  })

  test('the reviews of a whole document: they read it, those around it and the code before they leave their first comment', () => {
    for (const skill of ['review-requirements', 'review-design', 'requirements-and-design-in-step', 'link-design-to-code']) expect(WORKFLOW_SKILL_SOURCES[`builtin/${skill}`]).toBe('review')
  })
})
