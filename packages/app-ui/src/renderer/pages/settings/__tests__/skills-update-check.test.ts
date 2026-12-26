import { describe, expect, it } from 'bun:test'
import type { TFunction } from 'i18next'
import type { MarketplaceInstallState, SkillsMarketplaceError } from '@nexgile/shared/skills/marketplace/types'
import en from '@nexgile/shared/i18n/locales/en.json'
import { rateLimitResetTime, skillsErrorDetail, skillsUpdateCheckProblems } from '../skills-update-check'

const t = ((key: string, values?: Record<string, string>) =>
  (en as Record<string, string>)[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values![name]!)) as unknown as TFunction
const state = (name: string, updateError?: SkillsMarketplaceError, displayName = '') =>
  ({ name, displayName, ...(updateError ? { updateError } : {}) }) as unknown as MarketplaceInstallState
const resetAt = '2026-12-26T07:36:00.000Z'
const limited: SkillsMarketplaceError = { code: 'rate_limited', message: 'GitHub says no', details: { resetAt } }

describe('a check for updates that could not ask', () => {
  it('says one reason once, with every skill that it holds for and when to come back', () => {
    const time = rateLimitResetTime(limited)
    expect(time).toMatch(/\d/)
    expect(skillsUpdateCheckProblems([state('pdf', limited, 'PDF tools'), state('docx', limited), state('pdf', limited, 'PDF tools')], t))
      .toBe(`PDF tools, docx: GitHub's hourly request limit for anonymous access has been reached. Try again later. The limit resets at ${time}.`)
  })

  it('gives each other reason its line and leaves out the skills that were checked', () => {
    const lines = skillsUpdateCheckProblems([state('pdf', limited), state('fine'), state('gone', { code: 'not_found', message: '' })], t).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toBe('gone: This skill could not be found. It may have been moved or removed.')
  })

  it('names no time that GitHub did not give', () => {
    expect(rateLimitResetTime({ code: 'rate_limited', message: '' })).toBeUndefined()
    expect(rateLimitResetTime({ code: 'rate_limited', message: '', details: { resetAt: 'soon' } })).toBeUndefined()
    expect(rateLimitResetTime({ code: 'network', message: '', details: { resetAt } })).toBeUndefined()
  })
})

describe('what an error says besides its headline', () => {
  const headline = (code: SkillsMarketplaceError['code']) => t(`skillsMarketplace.errors.${code}`)

  it('does not say the sentence of a cancelled scan twice', () => {
    const cancelled: SkillsMarketplaceError = { code: 'scan_cancelled', message: 'The scan was cancelled. Nothing was installed.' }
    expect(skillsErrorDetail(cancelled, headline('scan_cancelled'))).toBeUndefined()
  })

  it('keeps the reason of the source, also under a headline of its own', () => {
    const refused: SkillsMarketplaceError = { code: 'unsupported', message: 'Paste a link to a folder on GitHub.' }
    expect(skillsErrorDetail(refused, headline('unsupported'))).toBe('Paste a link to a folder on GitHub.')
    expect(skillsErrorDetail({ code: 'network', message: ' ' }, headline('network'))).toBeUndefined()
  })

  it("leaves GitHub's own sentence out, which has the limit in UTC", () => {
    expect(skillsErrorDetail(limited, headline('rate_limited'))).toBeUndefined()
  })
})
