import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { AI_KEY_CHECK_RESULTS, type AiKeyCheck } from '@nexgile/platform-client'
import { checkKey, checkWords, savedWords } from '../ai-key-check'

setupI18n()
const t = i18n.getFixedT('en')
const said = (result: AiKeyCheck['result']) => checkWords(t, 'DeepSeek', { result, model: result === 'not_tried' ? null : 'deepseek-chat' })

describe('what is said of a key that was just entered', () => {
  test('every answer has a sentence of its own, with the name of the connection', () => {
    const all = AI_KEY_CHECK_RESULTS.map(said)
    expect(new Set(all).size).toBe(AI_KEY_CHECK_RESULTS.length)
    for (const words of all) expect(words).toMatch(/^[^{}]+\.$/)
    expect(said('works')).toBe('DeepSeek answered: the key works.')
    expect(said('credentials')).toBe('DeepSeek does not accept the key, so no agent can answer with it. Replace the key.')
    expect(said('model')).toContain('the model deepseek-chat')
    // only a provider that was asked is said to have done something
    expect(said('not_tried')).not.toContain('DeepSeek')
  })

  test('it stands before what was saved; without a check only that is said', () => {
    expect(savedWords(t, 'DeepSeek', { result: 'works', model: 'deepseek-chat' }, 'DeepSeek was added.')).toBe('DeepSeek answered: the key works. DeepSeek was added.')
    expect(savedWords(t, 'DeepSeek', null, 'DeepSeek was added.')).toBe('DeepSeek was added.')
    expect(savedWords(t, 'Ours', null, 'Ours was added.', true)).toBe('Ours was added. A workspace that is open reaches this address from its next start on.')
    expect(checkWords(t, 'DeepSeek', null)).toBe('')
  })

  test('a check that fails is no answer: the key is stored all the same', async () => {
    const asked: unknown[] = []
    const answers = (run: () => Promise<unknown>) => ({ call: (async (...args: unknown[]) => { asked.push(args.slice(0, 2)); return run() }) as never })
    expect(await checkKey('org', 'one', answers(async () => ({ result: 'works', model: 'm' })))).toEqual({ result: 'works', model: 'm' })
    expect(asked).toEqual([['ai.connections.check', { params: { orgId: 'org', connectionId: 'one' } }]])
    expect(await checkKey('org', 'one', answers(() => Promise.reject(new Error('404'))))).toBeNull()
  })
})
