/**
 * COW-04: the 1M context window as its own model picker entry, and the effort control's
 * "Extra" and "Default" labels.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  applyContext1MEnv,
  context1MModelId,
  DISABLE_1M_CONTEXT_ENV,
  isContext1MModelId,
  offersContext1M,
  withContext1MEntries,
  withoutContext1M,
} from '../context-1m.ts'
import { getModelById, getModelContextWindow, type ModelDefinition } from '../models.ts'
import { isModelAllowed } from '../../managed-settings/match.ts'
import { persistentContextKey } from '../../agent/claude-agent/persistent-query.ts'
import { recommendedThinkingLevel, THINKING_LEVELS } from '../../agent/thinking-levels.ts'

const claude = { providerType: 'anthropic' }
const vertexClaude = (enable1MContext: boolean) => ({
  providerType: 'anthropic',
  vertex: { family: 'claude' as const, projectId: 'p', region: 'us-east5', enable1MContext },
})

describe('1M context entry ids', () => {
  it('adds and strips the [1m] suffix', () => {
    expect(context1MModelId('claude-opus-4-8')).toBe('claude-opus-4-8[1m]')
    expect(context1MModelId('claude-opus-4-8[1m]')).toBe('claude-opus-4-8[1m]')
    expect(withoutContext1M('claude-opus-4-8[1m]')).toBe('claude-opus-4-8')
    expect(withoutContext1M('claude-opus-4-8')).toBe('claude-opus-4-8')
    expect(isContext1MModelId('claude-opus-4-8[1m]')).toBe(true)
    expect(isContext1MModelId('claude-opus-4-8')).toBe(false)
  })

  it('is the same model, run with the 1M window', () => {
    expect(getModelById('claude-opus-4-8[1m]')?.id).toBe('claude-opus-4-8')
    expect(getModelContextWindow('claude-opus-4-8[1m]')).toBe(1_000_000)
    expect(getModelContextWindow('claude-sonnet-4-6[1m]')).toBe(1_000_000)
  })

  it('is allowed wherever the organization allows its model', () => {
    expect(isModelAllowed({ allowedModels: ['claude-opus-*'] }, 'claude-opus-4-8[1m]')).toBe(true)
    expect(isModelAllowed({ allowedModels: ['claude-sonnet-*'] }, 'claude-opus-4-8[1m]')).toBe(false)
  })
})

describe('where the 1M entry is offered', () => {
  it('Claude connections: models with a 1M window, while Extended Context (1M) is on', () => {
    expect(offersContext1M(claude, 'claude-opus-4-8', true)).toBe(true)
    expect(offersContext1M(claude, 'claude-opus-4-8[1m]', true)).toBe(true)
    expect(offersContext1M(claude, 'claude-opus-4-8', false)).toBe(false)
    // 200K models have no 1M entry
    expect(offersContext1M(claude, 'claude-haiku-4-5-20251001', true)).toBe(false)
    expect(offersContext1M(claude, 'claude-opus-4-6', true)).toBe(false)
  })

  it('Claude on Vertex AI: its 1M models, while the connection asks for 1M', () => {
    expect(offersContext1M(vertexClaude(true), 'claude-opus-4-6', false)).toBe(true)
    expect(offersContext1M(vertexClaude(true), 'claude-sonnet-4-5@20250929', false)).toBe(true)
    expect(offersContext1M(vertexClaude(true), 'claude-opus-5', true)).toBe(false)
    expect(offersContext1M(vertexClaude(false), 'claude-opus-4-6', true)).toBe(false)
  })

  it('not on Microsoft Foundry deployments', () => {
    expect(offersContext1M({ providerType: 'anthropic', foundry: { resource: 'r', deployments: ['claude-opus-4-8'] } }, 'claude-opus-4-8', true)).toBe(false)
  })

  it('never on the Pi backend', () => {
    expect(offersContext1M({ providerType: 'pi' }, 'claude-opus-4-8', true)).toBe(false)
    expect(offersContext1M({ providerType: 'pi_compat' }, 'claude-opus-4-8', true)).toBe(false)
  })
})

describe('the picker list', () => {
  it('puts each 1M entry right after its model, under its name with "1M context window"', () => {
    const list = withContext1MEntries(['claude-opus-4-8', 'claude-haiku-4-5-20251001'], claude, true)
    expect(list.map(m => (typeof m === 'string' ? m : m.id))).toEqual(['claude-opus-4-8', 'claude-opus-4-8[1m]', 'claude-haiku-4-5-20251001'])
    const entry = list[1] as ModelDefinition
    expect(entry.name).toBe(getModelById('claude-opus-4-8')!.shortName)
    expect(entry.descriptionKey).toBe('chat.modelPicker.context1M')
    expect(entry.contextWindow).toBe(1_000_000)
  })

  it('keeps model objects and adds no entry twice', () => {
    const opus = getModelById('claude-opus-4-8')!
    const list = withContext1MEntries([opus, { ...opus, id: 'claude-opus-4-8[1m]' }], claude, true)
    expect(list.map(m => m.id)).toEqual(['claude-opus-4-8', 'claude-opus-4-8[1m]'])
    expect(list[0]).toBe(opus)
  })

  it('is unchanged where no entry is offered', () => {
    const models = ['claude-opus-4-8', 'claude-sonnet-4-6']
    expect(withContext1MEntries(models, claude, false)).toEqual(models)
    expect(withContext1MEntries(models, { providerType: 'pi' }, true)).toEqual(models)
  })
})

describe('the CLI runs 1M only for the 1M entry', () => {
  it('turns 1M off for every other model and leaves it on for the 1M entry', () => {
    const env = { PATH: '/bin', [DISABLE_1M_CONTEXT_ENV]: '1' }
    expect(applyContext1MEnv({ PATH: '/bin' }, 'claude-opus-4-8')[DISABLE_1M_CONTEXT_ENV]).toBe('1')
    expect(DISABLE_1M_CONTEXT_ENV in applyContext1MEnv(env, 'claude-opus-4-8[1m]')).toBe(false)
    expect(applyContext1MEnv(env, 'claude-opus-4-8[1m]').PATH).toBe('/bin')
    // The input is not changed
    expect(env[DISABLE_1M_CONTEXT_ENV]).toBe('1')
  })

  it('starts a new query when a session switches between the entries', () => {
    expect(persistentContextKey({ env: applyContext1MEnv({}, 'claude-opus-4-8') })).toBe('standard')
    expect(persistentContextKey({ env: applyContext1MEnv({}, 'claude-opus-4-8[1m]') })).toBe('1m')
  })
})

describe('the effort control (COW-04)', () => {
  const en = JSON.parse(readFileSync(join(import.meta.dir, '../../i18n/locales/en.json'), 'utf-8')) as Record<string, string>

  it('shows xhigh as Extra and keeps None (off), Low … Max', () => {
    const labels = THINKING_LEVELS.map(level => en[level.nameKey])
    expect(labels).toEqual(['None', 'Minimal', 'Low', 'Medium', 'High', 'Extra', 'Max'])
    expect(en['thinking.recommended']).toBe('Default')
    expect(en['chat.modelPicker.context1M']).toBe('1M context window')
  })

  it('marks the model\'s recommended level Default: Extra on Opus 4.7 to 5, else Medium', () => {
    for (const model of ['claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-opus-5[1m]', 'pi/claude-opus-4-8', 'us.anthropic.claude-opus-4-8-v1:0', 'anthropic/claude-opus-4.8']) {
      expect(recommendedThinkingLevel(model)).toBe('xhigh')
    }
    // Anthropic's own start for Opus 5.5, Opus 5.6 and Sonnet 5.6 is medium.
    for (const model of ['claude-opus-5-6', 'claude-opus-5-5[1m]', 'us.anthropic.claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-4-6', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001', 'gpt-5', 'pi/gemini-2.5-pro']) {
      expect(recommendedThinkingLevel(model)).toBe('medium')
    }
    expect(recommendedThinkingLevel(undefined)).toBe('medium')
    expect(recommendedThinkingLevel({ id: 'claude-opus-4-8' })).toBe('xhigh')
  })
})
