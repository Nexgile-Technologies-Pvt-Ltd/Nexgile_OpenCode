/**
 * Guards the volatile/stable context split (issue #862).
 *
 * The Pi adapter folded volatile context (date/time, session_state, sources)
 * into the cached system prefix, re-stamping it every turn and killing
 * prompt-cache reuse. The fix splits PromptBuilder.buildContextParts() into
 * buildVolatileContextParts() + buildStableContextParts() so the Pi path can
 * keep stable blocks in the system prompt and route volatile blocks to the user
 * tail (where the Claude path already puts everything).
 *
 * These tests pin three invariants:
 *  1. buildContextParts === [...volatile, ...stable] — the Claude path output is
 *     unchanged (same blocks, same order).
 *  2. Blocks are routed correctly: session_state + sources are volatile;
 *     workspace capabilities is stable.
 *  3. The one-shot mode-change signal is consumed exactly once, and only by the
 *     volatile builder — never by the stable builder.
 */
import { describe, it, expect, afterEach, setSystemTime } from 'bun:test'
import { TestAgent, createMockBackendConfig } from './test-utils.ts'
import { cleanupModeState, initializeModeState, setPermissionMode } from '../mode-manager.ts'
import { setSessionPromptOnly } from '../session-scoped-tool-callback-registry.ts'

// Matches createMockSession() in test-utils.ts
const SESSION_ID = 'test-session-id'
const OPTS = { plansFolderPath: '/tmp/plans', dataFolderPath: '/tmp/data' }
const SOURCE_BLOCK = '<sources>\nActive: none\n</sources>'

function makeBuilder() {
  return new TestAgent(createMockBackendConfig()).getPromptBuilder()
}

describe('PromptBuilder volatile/stable context split (issue #862)', () => {
  afterEach(() => cleanupModeState(SESSION_ID))

  it('buildContextParts equals [...volatile, ...stable] (Claude path stays byte-identical)', () => {
    // No pending one-shot signal → consume is a no-op → repeated calls are stable.
    cleanupModeState(SESSION_ID)
    // The date/time block carries a millisecond ISO stamp; freeze the clock so the
    // two builds compare equal instead of flaking when they straddle a millisecond.
    setSystemTime(new Date('2026-03-02T10:00:00.000Z'))
    try {
      const builder = makeBuilder()
      const composed = [
        ...builder.buildVolatileContextParts(OPTS, SOURCE_BLOCK),
        ...builder.buildStableContextParts(),
      ]
      const combined = builder.buildContextParts(OPTS, SOURCE_BLOCK)
      expect(combined).toEqual(composed)
    } finally {
      setSystemTime()
    }
  })

  it('routes session_state + sources to volatile and workspace capabilities to stable', () => {
    cleanupModeState(SESSION_ID)
    const builder = makeBuilder()
    const volatileText = builder.buildVolatileContextParts(OPTS, SOURCE_BLOCK).join('\n')
    const stableText = builder.buildStableContextParts().join('\n')

    // session_state + source ride the volatile tail
    expect(volatileText).toContain('permissionMode:')
    expect(volatileText).toContain(SOURCE_BLOCK)
    // workspace capabilities is stable
    expect(stableText).toContain('<workspace_capabilities>')

    // The halves must not bleed into each other
    expect(volatileText).not.toContain('<workspace_capabilities>')
    expect(stableText).not.toContain('permissionMode:')
  })

  it('refreshes Merge Resolver guidance on every turn and removes it when switching modes', () => {
    const builder = makeBuilder()
    let slug = 'merge-resolver'
    builder.setCurrentModeProvider(() => ({ slug, name: slug }))
    for (let turn = 0; turn < 2; turn++) {
      const text = builder.buildVolatileContextParts(OPTS).join('\n')
      expect(text.match(/<merge_resolver_current_turn>/g)).toHaveLength(1)
      expect(text).toContain('do not copy commands from earlier assistant turns')
      expect(text).toContain('only when that status confirms the corresponding operation is active')
      expect(text).toContain('An explicit request to start a new merge/rebase or inspect a named PR')
    }
    expect(builder.buildStableContextParts().join('\n')).not.toContain('<merge_resolver_current_turn>')
    slug = 'code'
    expect(builder.buildVolatileContextParts(OPTS).join('\n')).not.toContain('<merge_resolver_current_turn>')
    slug = 'merge-resolver'
    expect(builder.buildVolatileContextParts(OPTS).join('\n')).toContain('<merge_resolver_current_turn>')
  })

  it('refreshes investigation rules in existing chats without changing other modes', () => {
    const builder = makeBuilder()
    let slug = 'issue-investigator'
    builder.setCurrentModeProvider(() => ({ slug, name: slug }))
    for (let turn = 0; turn < 2; turn++) {
      const text = builder.buildVolatileContextParts(OPTS).join('\n')
      expect(text.match(/<issue_investigator_current_turn>/g)).toHaveLength(1)
      expect(text).toContain('JSON strings "NaN" and "Infinity"')
      expect(text).toContain('NOT APPLICABLE')
      expect(text).toContain('missing OR inaccessible')
      expect(text).toContain('do not run even git status')
      expect(text).toContain('never post duplicates')
      expect(text).toContain('enumerate with git branch -a')
      expect(text).toContain('git for-each-ref and git merge-base are not in its default allowlist')
      expect(text).toContain('git branch -a --contains COMMIT')
      expect(text).toContain('git ls-remote --heads origin')
      expect(text).toContain('does NOT prove absence of a fix')
      expect(text).toContain('Branch names do not establish')
      expect(text).toContain('Reading only schemas.py proves only what that schema contains')
      expect(text).toContain('unresolved with the current credentials; missing or inaccessible remain possible')
      expect(text).toContain('Apply the same evidence qualifications in headlines, tables and conclusions')
    }
    expect(builder.buildStableContextParts().join('\n')).not.toContain('<issue_investigator_current_turn>')
    for (slug of ['code', 'docs-extractor', 'merge-resolver', 'pr-fixer']) {
      expect(builder.buildVolatileContextParts(OPTS).join('\n')).not.toContain('<issue_investigator_current_turn>')
    }
  })

  it('consumes the one-shot mode-change signal exactly once, only on the volatile path', () => {
    initializeModeState(SESSION_ID, 'safe')
    setPermissionMode(SESSION_ID, 'allow-all', {
      changedBy: 'user',
      changedAt: '2026-03-02T10:00:00.000Z',
    })
    const builder = makeBuilder()

    // Stable path never touches the one-shot signal.
    expect(builder.buildStableContextParts().join('\n')).not.toContain('modeChangeUserSignal:')

    // Volatile path emits it on the first call, then never again.
    const first = builder.buildVolatileContextParts(OPTS, SOURCE_BLOCK).join('\n')
    const second = builder.buildVolatileContextParts(OPTS, SOURCE_BLOCK).join('\n')
    expect(first).toContain('modeChangeUserSignal:')
    expect(second).not.toContain('modeChangeUserSignal:')
  })

  it('a session that works from its prompt alone is told the day, and nothing that is new in each session', () => {
    const at = (time: string) => {
      setSystemTime(new Date(time))
      const builder = makeBuilder()
      builder.setCurrentModeProvider(() => ({ slug: 'code', name: 'Code' }))
      return builder.buildContextParts(OPTS, SOURCE_BLOCK)
    }
    setSessionPromptOnly(SESSION_ID, true)
    try {
      const parts = at('2026-03-02T10:00:00.000Z')
      expect(parts).toEqual([expect.stringContaining('Monday, March 2, 2026')])
      // a provider reads again for little only what stands behind the very same words
      expect(at('2026-03-02T10:07:31.250Z')).toEqual(parts)
      setSessionPromptOnly(SESSION_ID, false)
      expect(at('2026-03-02T10:00:00.000Z').join('\n')).toContain('<session_state>')
    } finally {
      setSystemTime()
      setSessionPromptOnly(SESSION_ID, false)
    }
  })

  it('refreshes Docs Extractor validation in existing chats without leaking into other modes or cached context', () => {
    const builder = makeBuilder()
    let slug = 'docs-extractor'
    builder.setCurrentModeProvider(() => ({ slug, name: slug }))
    for (let turn = 0; turn < 2; turn++) {
      const text = builder.buildVolatileContextParts(OPTS).join('\n')
      expect(text.match(/<docs_extractor_validation>/g)).toHaveLength(1)
      expect(text).toContain('parse the exact saved file')
      expect(text).toContain('actual 1-based line numbers')
      expect(text).toContain('match it to the cited source')
      expect(text).toContain('Never append prose after a closed quoted scalar')
    }
    expect(builder.buildStableContextParts().join('\n')).not.toContain('<docs_extractor_validation>')
    for (slug of ['code', 'merge-resolver', 'pr-fixer', 'docgen']) {
      expect(builder.buildVolatileContextParts(OPTS).join('\n')).not.toContain('<docs_extractor_validation>')
    }
    slug = 'docs-extractor'
    expect(builder.buildVolatileContextParts(OPTS).join('\n')).toContain('<docs_extractor_validation>')
  })
})
