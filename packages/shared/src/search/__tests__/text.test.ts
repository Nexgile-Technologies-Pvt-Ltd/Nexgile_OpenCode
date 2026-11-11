import { describe, expect, it } from 'bun:test'
import { matchesSearchQuery, matchesSearchSubstring, normalizeSearchText, searchItems } from '../text'

describe('literal UI search', () => {
  it('matches word starts, not misleading substrings inside longer words', () => {
    expect(matchesSearchQuery('national', 'International Call', 'maxwellinternational.ai')).toBe(false)
    expect(matchesSearchQuery('national weath', 'Smithery AI National Weather Service')).toBe(true)
    expect(matchesSearchQuery('weather national', 'smithery/national-weather-service')).toBe(true)
    expect(matchesSearchQuery('national missing', 'National Weather Service')).toBe(false)
    expect(matchesSearchSubstring('national', 'International')).toBe(true)
  })
  it('ranks exact names, name prefixes, name phrases and metadata in that order', () => {
    const items = [
      { name: 'United States Weather', description: 'National Weather Service data' },
      { name: 'Smithery AI National Weather Service' },
      { name: 'National Weather Service' },
      { name: 'National Weather' },
      { name: 'International Weather' },
    ]
    expect(searchItems(items, ' National  Weather ', s => [s.name, s.description]).map(s => s.name)).toEqual([
      'National Weather', 'National Weather Service', 'Smithery AI National Weather Service', 'United States Weather',
    ])
    expect(searchItems(items, '', s => [s.name])).toEqual(items)
    expect(items[0]!.name).toBe('United States Weather')
  })
  it('re-ranks appended pages without changing equally relevant results', () => {
    const existing = ['National Weather Service', 'National Weather Alerts']
    expect(searchItems([...existing, 'National Weather'], 'national weather', s => [s])).toEqual(['National Weather', ...existing])
  })
  it('ignores case, surrounding whitespace and repeated whitespace', () => {
    expect(matchesSearchQuery('  FRONTEND \t design  ', 'Frontend Design')).toBe(true)
    expect(matchesSearchQuery(' \n ', undefined)).toBe(true)
  })
  it('requires every word and supports words across fields in any order', () => {
    expect(matchesSearchQuery('design anthropic', 'Frontend Design', 'Anthropic')).toBe(true)
    expect(matchesSearchQuery('anthropic design', 'Frontend Design', 'Anthropic')).toBe(true)
    expect(matchesSearchQuery('design missing', 'Frontend Design', 'Anthropic')).toBe(false)
    expect(matchesSearchQuery('xy', 'x', 'y')).toBe(false)
  })
  it('matches partial names without interpreting regex or ignoring punctuation', () => {
    expect(matchesSearchQuery('smit', 'Smithery AI CLI')).toBe(true)
    expect(matchesSearchQuery('smit', 'Frontend Design')).toBe(false)
    expect(matchesSearchQuery('c++', 'C++ Guide')).toBe(true)
    expect(matchesSearchQuery('c++', 'CSS Guide')).toBe(false)
    expect(matchesSearchQuery('.*', 'Anything')).toBe(false)
    expect(matchesSearchQuery('[', '[Draft]')).toBe(true)
    expect(matchesSearchQuery('/tools', 'acme/tools')).toBe(true)
  })
  it('handles Unicode, including equivalent composed characters', () => {
    expect(matchesSearchQuery('café', 'Cafe\u0301')).toBe(true)
    expect(matchesSearchQuery('設計', '画面設計')).toBe(true)
    expect(normalizeSearchText(' ＭＯＤＥＬ ')).toBe('model')
  })
})
