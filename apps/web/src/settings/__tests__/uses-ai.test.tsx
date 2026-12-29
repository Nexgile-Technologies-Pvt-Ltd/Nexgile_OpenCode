/**
 * "AI in this organisation" on Settings > AI (`UsesAiPanel.tsx`): what it says to whom, and that the menu follows the switch.
 * The page around it, each role and what the rest of the product does then: apps/web/e2e/specs/specs-no-ai.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { OrgSwitchView } from '../OrgSwitchPanel'
import { followFlags, USES_AI_WORDS } from '../UsesAiPanel'

const view = (o: { enabled: boolean; canEdit: boolean; saved?: boolean }): string =>
  render(<OrgSwitchView name="uses-ai" words={USES_AI_WORDS} busy={false} saved={o.saved ?? false} problem={null} onChange={() => {}} enabled={o.enabled} canEdit={o.canEdit} />)

describe('what it says', () => {
  test('an owner or admin gets the switch, everybody else a sentence', () => {
    expect(view({ enabled: true, canEdit: true })).toContain('data-uses-ai-switch')
    for (const [enabled, key] of [[true, 'web.settings.ai.use.onReadOnly'], [false, 'web.settings.ai.use.offReadOnly']] as const) {
      const html = view({ enabled, canEdit: false })
      expect(html).not.toContain('data-uses-ai-switch')
      expect(textOf(html)).toContain(en(key))
    }
  })
  test('what was saved is said', () => {
    expect(textOf(view({ enabled: false, canEdit: true, saved: true }))).toContain(en('web.settings.ai.use.savedOff'))
    expect(textOf(view({ enabled: true, canEdit: true, saved: true }))).toContain(en('web.settings.ai.use.savedOn'))
  })
})

describe('followFlags', () => {
  /** A store whose answers follow each other; the last one stays. */
  function storeOf(...answers: boolean[]) {
    const seen: string[] = []
    return {
      seen,
      load: async (orgId: string) => { seen.push(orgId) },
      isOn: (_orgId: string, flag: string) => flag === 'cloud.ai' && answers[Math.min(seen.length, answers.length) - 1]!,
    } as unknown as Parameters<typeof followFlags>[2] & { seen: string[] }
  }
  test('reads until the answer is the new one', async () => {
    const store = storeOf(true, true, false)
    await followFlags('org-1', false, store, 0)
    expect(store.seen).toEqual(['org-1', 'org-1', 'org-1'])
  })
  test('one look is enough where the first answer is the new one, and it does not look for ever', async () => {
    const first = storeOf(true)
    await followFlags('org-1', true, first, 0)
    expect(first.seen).toHaveLength(1)
    const never = storeOf(true)
    await followFlags('org-1', false, never, 0)
    expect(never.seen).toHaveLength(10)
  })
})
