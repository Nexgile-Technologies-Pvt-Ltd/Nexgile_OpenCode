/**
 * ACC-5: "Nexgile's model" on Settings > AI (`AiHostedModelPanel.tsx`), rendered on the server with the real English
 * strings: what it says for each state (in use, a default connection first, an allow-list that leaves it out, turned
 * off), the switch for owners and the read-only line for everyone else, saving, the day's cap as money, and that the
 * key or an address never reaches the page (the answer has none). The page around it, each role and axe:
 * apps/web/e2e/specs/specs-hosted-model.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { AiHostedModel } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { formatUsd, hostedModelStatus, HostedModelView } from '../AiHostedModelPanel'

const model = (o: Partial<AiHostedModel> = {}): AiHostedModel => ({
  offered: true,
  enabled: true,
  inUse: true,
  modelsAllowed: true,
  canChange: true,
  provider: 'anthropic',
  models: ['claude-opus-5-5'],
  dailyCostUsd: 5,
  ...o,
})

function view(m: AiHostedModel, o: { busy?: boolean; notice?: string | null } = {}): string {
  return render(<HostedModelView model={m} busy={o.busy ?? false} notice={o.notice ?? null} problem={null} onToggle={() => {}} />)
}

describe('the status line', () => {
  test('hostedModelStatus: off first, then in use, then why not', () => {
    expect(hostedModelStatus(model())).toBe('inUse')
    expect(hostedModelStatus(model({ inUse: false }))).toBe('notInUse')
    expect(hostedModelStatus(model({ inUse: false, modelsAllowed: false }))).toBe('notAllowed')
    expect(hostedModelStatus(model({ enabled: false, inUse: false }))).toBe('off')
    expect(hostedModelStatus(model({ enabled: false, inUse: false, modelsAllowed: false }))).toBe('off')
  })

  test('each state in words, as a status for screen readers; in use names the models', () => {
    const cases: Array<[AiHostedModel, string, Record<string, unknown>?]> = [
      [model({ models: ['claude-opus-5-5', 'claude-haiku-5-5'] }), 'web.settings.ai.hostedInUse', { models: 'claude-opus-5-5, claude-haiku-5-5' }],
      [model({ inUse: false }), 'web.settings.ai.hostedNotInUse'],
      [model({ inUse: false, modelsAllowed: false, models: [] }), 'web.settings.ai.hostedNotAllowed'],
      [model({ enabled: false, inUse: false }), 'web.settings.ai.hostedOff'],
    ]
    for (const [m, key, values] of cases) {
      const html = view(m)
      expect(html).toMatch(/<p[^>]*data-ai-hosted-state="[a-zA-Z]+"[^>]*role="status"/)
      expect(textOf(html)).toContain(en(key, values))
    }
  })

  test("the help names the day's cap as money, in the reader's locale", () => {
    expect(textOf(view(model({ dailyCostUsd: 5 })))).toContain(en('web.settings.ai.hostedHelp', { cost: '$5.00' }))
    expect(formatUsd(2.5, 'en')).toBe('$2.50')
    expect(formatUsd(0.1, 'de')).toMatch(/0,10\s?\$/)
    // a locale the runtime does not know still gives a number
    expect(formatUsd(1, 'xx-invalid-@@')).toMatch(/1\.00/)
  })
})

describe('who may change it', () => {
  test('an owner: a switch, checked when on, described by the help; off: unchecked', () => {
    const on = view(model())
    expect(on).toMatch(/<input[^>]*type="checkbox"[^>]*role="switch"[^>]*checked=""/)
    const describedBy = /aria-describedby="([^"]+)"/.exec(on)?.[1]
    expect(describedBy).toBeTruthy()
    expect(on).toContain(`id="${describedBy}"`)
    expect(textOf(on)).toContain(en('web.settings.ai.hostedSwitch'))
    expect(on).not.toContain('data-ai-hosted-read-only')
    const off = view(model({ enabled: false, inUse: false }))
    expect(off).toMatch(/<input[^>]*role="switch"/)
    expect(off).not.toMatch(/<input[^>]*checked=""/)
  })

  test('anyone else: no switch, a line that owners change it', () => {
    const html = view(model({ canChange: false }))
    expect(html).not.toContain('<input')
    expect(html).toContain('data-ai-hosted-read-only=""')
    expect(textOf(html)).toContain(en('web.settings.ai.hostedOwnersOnly'))
  })

  test('while it saves: the switch is disabled and the page says so; the notice after', () => {
    const saving = view(model(), { busy: true })
    expect(saving).toMatch(/<input[^>]*disabled=""/)
    expect(textOf(saving)).toContain(en('web.settings.ai.hostedSaving'))
    const saved = view(model({ enabled: false, inUse: false }), { notice: en('web.settings.ai.hostedTurnedOff') })
    expect(textOf(saved)).toContain("Nexgile's model is off.")
  })

  test('the strings say what they mean and do not say organisation (they show in personal spaces too)', () => {
    for (const key of ['hostedTitle', 'hostedHelp', 'hostedInUse', 'hostedNotInUse', 'hostedNotAllowed', 'hostedOff', 'hostedSwitch', 'hostedOwnersOnly', 'hostedTurnedOn', 'hostedTurnedOff', 'slugReserved']) {
      const text = en(`web.settings.ai.${key}`, { cost: '$5.00', models: 'm' })
      expect(text).not.toBe(`web.settings.ai.${key}`)
      expect(text).not.toMatch(/organi[sz]ation/i)
    }
  })
})
