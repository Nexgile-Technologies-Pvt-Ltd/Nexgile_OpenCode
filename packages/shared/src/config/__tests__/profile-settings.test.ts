import { describe, expect, it } from 'bun:test'
import {
  PROFILE_ERROR_MESSAGES,
  ProfileError,
  canDeleteProfile,
  getProfileReasoningEffort,
  normalizeProfileModelSettings,
  profileModelSettingsForm,
  profileModelSettingsFromForm,
  uniqueProfileSlug,
  validateProfileName,
} from '../profile-settings.ts'
import { StoredConfigSchema } from '../validators.ts'
import en from '../../i18n/locales/en.json'

describe('PRV-03 profile model settings', () => {
  it('keeps every valid model setting', () => {
    const settings = {
      reasoningEffort: 'high',
      verbosity: 'low',
      temperature: 0.7,
      rateLimitSeconds: 10,
      consecutiveMistakeLimit: 3,
      customModelInfo: {
        maxTokens: 8192,
        contextWindow: 200000,
        supportsImages: true,
        supportsComputerUse: false,
        supportsPromptCache: true,
        inputPrice: 3,
        outputPrice: 15,
        cacheReadsPrice: 0.3,
        cacheWritesPrice: 3.75,
      },
    }
    expect(normalizeProfileModelSettings(settings)).toEqual(settings as never)
  })

  it('says which field of the form holds no usable number, and what that field takes', () => {
    const refused = (values: Partial<ReturnType<typeof profileModelSettingsForm>>) => {
      const result = profileModelSettingsFromForm({ ...profileModelSettingsForm(undefined), ...values }, undefined)
      return result.ok ? null : result.error
    }
    expect(refused({ rateLimitSeconds: '-5' })).toEqual({ field: 'rateLimitSeconds', needs: 'number' })
    expect(refused({ consecutiveMistakeLimit: '1.5' })).toEqual({ field: 'consecutiveMistakeLimit', needs: 'whole' })
    // The words name the smallest and the largest size: "0 or more" would send the person round in a circle.
    // With a window of 12 tokens the agent's instructions leave room for one token, and every answer is cut off.
    const window = { field: 'contextWindow', needs: 'tokens', min: 4_096, max: 100_000_000 } as const
    const answer = { field: 'maxTokens', needs: 'tokens', min: 256, max: 100_000_000 } as const
    for (const size of ['0', '12', '4095', '4096.5', '100000001']) expect(refused({ contextWindow: size })).toEqual(window)
    for (const size of ['0', '1', '255', '999999999999']) expect(refused({ maxTokens: size })).toEqual(answer)
    expect(refused({ rateLimitSeconds: '0', consecutiveMistakeLimit: '0', inputPrice: '0', maxTokens: '256', contextWindow: '4096' })).toBeNull()
  })

  it('drops invalid values and returns undefined when nothing is left', () => {
    expect(normalizeProfileModelSettings(undefined)).toBeUndefined()
    expect(normalizeProfileModelSettings({})).toBeUndefined()
    expect(normalizeProfileModelSettings({
      reasoningEffort: 'extreme',
      verbosity: 'loud',
      temperature: 3,
      rateLimitSeconds: -1,
      consecutiveMistakeLimit: 1.5,
      customModelInfo: { maxTokens: 0, contextWindow: 1.5, inputPrice: -2, supportsImages: 'yes' },
    })).toBeUndefined()
    // The legacy "think" level becomes medium, like everywhere else
    expect(normalizeProfileModelSettings({ reasoningEffort: 'think', temperature: 0 })).toEqual({ reasoningEffort: 'medium', temperature: 0 })
  })

  it('reads the reasoning effort a profile starts sessions with', () => {
    expect(getProfileReasoningEffort({ modelSettings: { reasoningEffort: 'low' } })).toBe('low')
    expect(getProfileReasoningEffort({})).toBeUndefined()
    expect(getProfileReasoningEffort(null)).toBeUndefined()
  })

  it('accepts profiles with and without settings in config.json', () => {
    const base = { workspaces: [], activeWorkspaceId: null, activeSessionId: null }
    const connection = { slug: 'a', name: 'A', providerType: 'anthropic', authType: 'api_key', createdAt: 1 }
    expect(StoredConfigSchema.safeParse({ ...base, llmConnections: [connection] }).success).toBe(true)
    expect(StoredConfigSchema.safeParse({
      ...base,
      llmConnections: [{ ...connection, modelSettings: { reasoningEffort: 'high', rateLimitSeconds: 5 }, credentialsFrom: 'b' }],
    }).success).toBe(true)
    expect(StoredConfigSchema.safeParse({
      ...base,
      llmConnections: [{ ...connection, modelSettings: { reasoningEffort: 'extreme' } }],
    }).success).toBe(false)
  })
})

describe('PRV-03 profile names and delete rule', () => {
  const profiles = [
    { slug: 'anthropic-api', name: 'Anthropic' },
    { slug: 'fast', name: 'Fast coder' },
  ]

  it('refuses empty and duplicate names with the reference codes', () => {
    expect(validateProfileName('   ', profiles)).toBe('nameEmpty')
    expect(validateProfileName('Fast coder', profiles)).toBe('nameExists')
    expect(validateProfileName('  fast CODER ', profiles)).toBe('nameExists')
    expect(validateProfileName('Deep thinker', profiles)).toBeNull()
  })

  it('lets a profile keep its own name when renamed', () => {
    expect(validateProfileName('Fast coder', profiles, 'fast')).toBeNull()
    expect(validateProfileName('Anthropic', profiles, 'fast')).toBe('nameExists')
  })

  it('never allows deleting the only profile', () => {
    expect(canDeleteProfile([{}])).toBe(false)
    expect(canDeleteProfile([])).toBe(false)
    expect(canDeleteProfile([{}, {}])).toBe(true)
  })

  it('uses the reference wording for refusals, also in en.json', () => {
    expect(PROFILE_ERROR_MESSAGES.cannotDeleteOnlyProfile).toBe("This is the only connection, so it can't be deleted. Add another one first.")
    expect(PROFILE_ERROR_MESSAGES.nameEmpty).toBe('Name cannot be empty')
    expect(PROFILE_ERROR_MESSAGES.nameExists).toBe('A profile with this name already exists')
    const messages = en as Record<string, string>
    for (const [code, message] of Object.entries(PROFILE_ERROR_MESSAGES)) {
      expect(messages[`settings.ai.profiles.${code}`]).toBe(message)
    }
    const error = new ProfileError('cannotDeleteOnlyProfile')
    expect(error.code).toBe('cannotDeleteOnlyProfile')
    expect(error.message).toBe("This is the only connection, so it can't be deleted. Add another one first.")
  })

  it('makes unique slugs for new profiles', () => {
    expect(uniqueProfileSlug('Deep Thinker!', new Set())).toBe('deep-thinker')
    expect(uniqueProfileSlug('Deep thinker', new Set(['deep-thinker', 'deep-thinker-2']))).toBe('deep-thinker-3')
    expect(uniqueProfileSlug('???', new Set())).toBe('profile')
  })
})
