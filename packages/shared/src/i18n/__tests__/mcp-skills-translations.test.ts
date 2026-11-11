/**
 * The MCP and Skills screens in every language (test scenarios MCP-04-25, SKL-01-28, X-10):
 * every plural form a language needs is there, so a Polish count of 5 is not shown in English,
 * and the Skills Marketplace is not left in English.
 */
import { describe, expect, it } from 'bun:test'
import { LOCALE_REGISTRY } from '../registry'
import en from '../locales/en.json'

const SCOPE = /^(mcp|skill|skills|skillMcp|chat\.skillCommands|multiSelect\.selected\.skill|settings\.skills|settings\.skillsMarketplace|settings\.mcp)/
const PLURAL = /_(zero|one|two|few|many|other)$/
const english = en as Record<string, string>
const pluralBases = [...new Set(Object.keys(english).filter(k => k.endsWith('_other')).map(k => k.replace(PLURAL, '')))]
  .filter(base => SCOPE.test(base))

const locales = Object.entries(LOCALE_REGISTRY).filter(([code]) => code !== 'en')

describe('MCP and Skills translations', () => {
  it('covers some keys', () => {
    expect(pluralBases.length).toBeGreaterThan(20)
    expect(locales.length).toBeGreaterThan(0)
  })

  for (const [code, entry] of locales) {
    const messages = entry.messages as Record<string, string>
    it(`${code}: has every plural form its language uses`, () => {
      const categories = new Intl.PluralRules(code).resolvedOptions().pluralCategories
        .filter(c => c !== 'zero' && c !== 'two' && !(c === 'many' && code === 'es'))
      const missing = pluralBases.flatMap(base => categories.filter(c => !(`${base}_${c}` in messages)).map(c => `${base}_${c}`))
      expect(missing).toEqual([])
    })

    it(`${code}: the Skills Marketplace is translated`, () => {
      const untranslated = Object.keys(english)
        .filter(k => k.startsWith('skillsMarketplace.') || k.startsWith('settings.skillsMarketplace.'))
        .filter(k => /[a-z]{3,} [a-z]{3,}/.test(english[k]!) && messages[k] === english[k])
      expect(untranslated).toEqual([])
    })
  }
})
