/** The makers of models that stand ready to choose for a shared connection (BLD-1): the same as in the Console of a Runtime, and what each says about the texts that it gets. */
import { describe, expect, test } from 'bun:test'
import { MAKER_IDS, makerOf } from '@nexgile/agent-spec/model-makers'
import { ORG_MAKER_PRESETS } from '@nexgile/shared/config/provider-presets'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { connectionProblems, emptyConnectionForm, orgPresetOptions, presetLabel, withPreset } from '../ai-settings-org-model'
import { MakerFacts } from '../MakerFacts'
import { makerNow, READY_PRESETS } from '../makers'

const options = orgPresetOptions()
const usualOf = (preset: string): string => options.find(({ id }) => id === preset)?.url ?? ''
const now = (preset: string, address = '') => makerNow(preset, address, usualOf(preset))!
const said = (preset: string, address = ''): string => textOf(render(<MakerFacts {...now(preset, address)} />))

describe('the list', () => {
  test('has a preset for each maker, and each of them can be shared', () => {
    expect([...new Set(READY_PRESETS.map((preset) => now(preset).maker.id))]).toEqual([...MAKER_IDS])
    for (const preset of READY_PRESETS) expect([preset, options.find(({ id }) => id === preset)?.problem]).toEqual([preset, null])
  })

  test('without the switch it is as before, and a connection that is there has its name', () => {
    const before = orgPresetOptions({ offers: false }).map(({ id }) => id)
    const added = ORG_MAKER_PRESETS.map(({ key }) => key)
    expect(options.map(({ id }) => id).filter((id) => !before.includes(id)).sort()).toEqual([...added].sort())
    expect(added.some((id) => before.includes(id))).toBe(false)
    expect(presetLabel('nvidia')).toBe('Nvidia NIM')
  })

  test('leads to an address of the maker', () => {
    for (const preset of READY_PRESETS) expect([preset, now(preset).isAtMaker, usualOf(preset).startsWith('https://')]).toEqual([preset, true, true])
  })

  test('nothing but a key is missing, except for Cohere, whose models somebody chooses from a list', () => {
    for (const preset of READY_PRESETS) {
      const form = { ...withPreset(emptyConnectionForm(), preset), name: 'One', apiKey: 'a-key-of-a-test' }
      expect([preset, Object.keys(connectionProblems(form, { mode: 'add' }))]).toEqual([preset, preset === 'cohere' ? ['models'] : []])
    }
    expect(options.find(({ id }) => id === 'cohere')!.knownModels.length).toBeGreaterThan(0)
  })
})

describe('what a maker says', () => {
  test('each one: what it can, its limits, where data goes and whether it learns from it, with the pages and the day', () => {
    for (const preset of READY_PRESETS) {
      const html = render(<MakerFacts {...now(preset)} />)
      const { limits, data } = now(preset).maker
      for (const page of [limits.page, data.where, data.learnsPage]) expect(html, preset).toContain(`href="${page.replaceAll('&', '&amp;')}"`)
      const words = textOf(html)
      expect(words.match(/Dec 31, 2026|31 Dec 2026/g)?.length, preset).toBe(3)
      expect(words, preset).toContain(en('web.settings.ai.maker.learns'))
      // no text is missing, and none is a key
      expect(words, preset).not.toContain('web.settings.ai')
      expect(html.match(/rel="noreferrer"/g)!.length).toBe(html.match(/<a /g)!.length)
    }
  })

  test('in other words where it runs somewhere else', () => {
    expect(said('openai-eu')).toContain('Into: European Union.')
    expect(said('deepseek')).toContain('China')
    expect(said('nvidia')).toContain('only for trying things out')
    const own = said('nvidia', 'https://models.example.com/v1')
    expect(own).toContain(en('web.settings.ai.maker.goesUnknown'))
    expect(own).toContain(en('web.settings.ai.maker.learnsOwn'))
    expect(own).toContain(en('web.settings.ai.maker.limitsOwn'))
    expect(own).not.toContain('only for trying things out')
    expect(makerNow('anthropic', '', 'https://api.anthropic.com')).toBeNull()
  })

  test('the same facts as the Console has', () => {
    for (const id of MAKER_IDS) expect(READY_PRESETS.some((preset) => now(preset).maker === makerOf(id))).toBe(true)
  })
})
