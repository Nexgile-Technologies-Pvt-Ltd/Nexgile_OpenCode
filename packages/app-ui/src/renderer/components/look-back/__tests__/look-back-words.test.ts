import { describe, expect, it } from 'bun:test'
import type { TFunction } from 'i18next'
import { proposed } from '@nexgile/shared/look-back'
import { detourWords, durationWords, goodWords, moneyWords, proposalWords, targetWords, usedWords } from '../look-back-words'

const MINUTE = 60_000
/** Says the key with its values, so that a test sees which text was chosen and what goes into it. */
const t = ((key: string, values: Record<string, unknown> = {}) => [key.replace('lookBack.', ''), ...Object.values(values)].join(' ')) as unknown as TFunction

describe('the words of a look back', () => {
  it('says how long in the reader\'s language, and never nothing for something', () => {
    expect([0, 400, 40_000, 14 * MINUTE + 20_000, 60 * MINUTE, 80 * MINUTE, 30 * 60 * MINUTE].map(ms => durationWords(ms, 'en'))).toEqual(['0 sec', '1 sec', '40 sec', '14 min', '1 hr', '1 hr, 20 min', '30 hr'])
    expect(durationWords(59.7 * MINUTE, 'en')).toBe('1 hr')
    expect(durationWords(80 * MINUTE, 'de')).toBe('1 Std., 20 Min.')
    // A Mac leaves out the space behind a number
    expect(durationWords(80 * MINUTE, 'ja').replace(/(\d) /g, '$1')).toBe('1時間 20分')
  })

  it('says what it cost as Usage writes it, with a part of a cent', () => {
    expect([0, 1.32, 0.38, 0.015, 1234.5].map(usd => moneyWords(usd, 'en'))).toEqual(['$0.00', '$1.32', '$0.38', '$0.0150', '$1,234.50'])
    expect(moneyWords(1.32, 'en', true)).toBe('1.32 US dollars')
    expect(moneyWords(1.32, 'de', true)).toBe('1,32 US-Dollar')
  })

  it('says the program\'s own lines in the reader\'s language, and a model\'s as it wrote them', () => {
    const at = { step: 3, id: 'm3' }
    expect(proposalWords(proposed({ kind: 'instructions', at, text: 'x', line: { says: 'run_first', command: 'npm test', first: 'npm run db' }, by: 'record' }), t)).toBe('line.runFirst npm test npm run db')
    expect(proposalWords(proposed({ kind: 'instructions', at, text: 'x', line: { says: 'needs_service', command: 'npm test', service: 'mysql' }, by: 'record' }), t)).toBe('line.needsService npm test MySQL')
    expect(proposalWords(proposed({ kind: 'environment', at, text: 'x', service: 'postgres', by: 'record' }), t)).toBe('line.startService PostgreSQL')
    expect(proposalWords(proposed({ kind: 'environment', at, text: 'x', packages: ['jq', 'tree'], by: 'model' }), t)).toBe('line.install jq, tree')
    expect(proposalWords(proposed({ kind: 'ask', at, text: 'x', part: 'place', by: 'record' }), t)).toBe('line.askPlace')
    expect(proposalWords(proposed({ kind: 'memory', at, text: 'A total is never below 0.', by: 'model' }), t)).toBe('A total is never below 0.')
  })

  it('says where it goes to, and what was good', () => {
    expect([targetWords('memory', true, t), targetWords('memory', false, t), targetWords('folder', false, t)]).toEqual(['goes.workstreamMemory', 'goes.memory', 'goes.folder'])
    expect(goodWords({ kind: 'small_change', added: 7, removed: 1, files: 2 }, t)).toBe('good.smallChange 8')
  })

  it('says a tool of the app in words, and names the server of another one', () => {
    expect(usedWords({ tool: 'mcp__session__some_new_tool', text: '' })).toBe('Some New Tool')
    expect(usedWords({ tool: 'mcp__crm__get_customer', text: '7' })).toBe('get_customer (crm) 7')
    expect(usedWords({ tool: 'Run Command', text: 'bun test' })).toBe('Run Command bun test')
    expect(usedWords({ text: 'It is done' })).toBe('It is done')
  })

  it('keeps the backticks of a command inside its code', () => {
    const said = (text: string) => detourWords({ kind: 'command', text, times: 2, step: 3, id: 'm3', ms: 1, usd: 0 }, ((_key: string, { command }: { command: string }) => `Tried \`${command}\``) as unknown as TFunction)
    expect(said('npm test')).toBe('Tried `npm test`')
    expect(said('echo `date`')).toBe('Tried `` echo `date` ``')
  })
})
