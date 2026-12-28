/** CWK-4: the agent that tries a change out reads no files, so its instructions hold what the browser guide would tell it. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CONFIG_DIR } from '../../config/paths.ts'
import { ensureConfigDir } from '../../config/storage.ts'
import { TRY_OUT_PROMPT, TRY_OUT_TOOLS } from '../../modes/prompts/try-out-prompt.ts'
import { TRY_OUT_MODE_SLUG } from '../../threads/try-out.ts'
import { getBrowserToolHelp } from '../browser-tool-runtime.ts'
import type { PrerequisiteManager } from '../core/prerequisite-manager.ts'
import { TestAgent, createMockBackendConfig } from './test-utils.ts'

const guide = join(CONFIG_DIR, 'docs', 'browser-tools.md')
const wasThere = existsSync(guide)

describe('the browser of the agent that tries a change out', () => {
  beforeAll(() => {
    ensureConfigDir()
    mkdirSync(dirname(guide), { recursive: true })
    if (!wasThere) writeFileSync(guide, '# Browser Tools\n')
  })
  afterAll(() => {
    if (!wasThere) rmSync(guide, { force: true })
  })

  it('answers at once, while an agent that reads files still has to read the guide first', () => {
    expect(TRY_OUT_TOOLS as readonly string[]).not.toContain('read_file')
    const check = (modeSlug: string) => {
      const agent = new TestAgent(createMockBackendConfig({ modeSlug } as never))
      return (agent as unknown as { prerequisiteManager: PrerequisiteManager }).prerequisiteManager.checkPrerequisites('mcp__session__browser_tool').allowed
    }
    expect(check(TRY_OUT_MODE_SLUG)).toBe(true)
    expect(check('tester')).toBe(false)
    expect(check('code')).toBe(false)
  })

  it('is described in its instructions with commands that exist', () => {
    const section = TRY_OUT_PROMPT.split('THE BROWSER')[1]!.split('RULES')[0]!
    const help = getBrowserToolHelp()
    for (const command of ['navigate <url>', 'back', 'forward', 'snapshot', 'find <', 'click', 'fill', 'select', 'key ', 'scroll down 800', 'pick <value>', 'wait ', 'evaluate ', 'screenshot', '--help']) {
      expect(section).toContain(command)
      expect(help).toContain(command)
    }
    expect(section).toContain('browser_handle_dialog')
  })
})
