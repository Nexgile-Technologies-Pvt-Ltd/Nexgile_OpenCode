/** Which model answers behind a name (docs/agents/models.md#another-model-behind-the-same-name), without a database. */
import { describe, expect, test } from 'bun:test'
import type { ModelVersionRow } from '../../store/index.ts'
import { canMove, changesOfVersions, type ConnectionSettings, versionsOf } from '../index.ts'

const at = (text: string): Date => new Date(`2027-01-${text}:00Z`)
const row = (version: string, first: string, last: string): ModelVersionRow => ({ connection: 'own', model: 'large', version, firstAt: at(first), lastAt: at(last) })

describe('what is known of a model', () => {
  test('nobody has asked it: nothing, and after the first answer no day, because nobody knows what was before', () => {
    expect(versionsOf([])).toBeNull()
    expect(versionsOf([row('large-1', '02T10:00', '09T10:00')])).toEqual({ name: 'large-1', since: null, others: [], before: null })
  })
  test('another one answers: since its first answer, also a minute after the last one of the model before', () => {
    const rows = [row('large-1', '02T10:00', '09T10:00'), row('large-2', '09T10:01', '09T10:01')]
    expect(versionsOf(rows)).toEqual({ name: 'large-2', since: at('09T10:01'), others: [], before: { name: 'large-1', until: at('09T10:00') } })
    expect(versionsOf(rows.toReversed())).toEqual(versionsOf(rows))
    expect(changesOfVersions(rows.toReversed())).toEqual([{ at: at('09T10:01'), version: 'large-2', before: 'large-1' }])
  })
  test('while the maker changes, both answer in turns; two hours after the last answer of the old one it is gone', () => {
    const old = (last: string) => versionsOf([row('large-1', '02T10:00', last), row('large-2', '09T10:01', '09T18:00')])
    expect(old('09T17:20')).toEqual({ name: 'large-2', since: at('09T10:01'), others: ['large-1'], before: null })
    expect(old('09T15:59')).toEqual({ name: 'large-2', since: at('09T10:01'), others: [], before: { name: 'large-1', until: at('09T15:59') } })
  })
  test('the maker takes the new one back: the old one answers since then, and the new one was before it', () => {
    expect(versionsOf([row('large-1', '02T10:00', '12T10:00'), row('large-2', '09T10:01', '10T09:00')])).toEqual({ name: 'large-1', since: at('10T09:00'), others: [], before: { name: 'large-2', until: at('10T09:00') } })
  })
  test('of three, the one before is the one that answered last, and each has its day', () => {
    const rows = [row('large-3', '20T08:00', '25T08:00'), row('large-1', '02T10:00', '09T10:00'), row('large-2', '09T10:01', '19T23:00')]
    expect(versionsOf(rows)).toMatchObject({ name: 'large-3', since: at('20T08:00'), before: { name: 'large-2' } })
    expect(changesOfVersions(rows).map(({ version, before }) => [version, before])).toEqual([['large-2', 'large-1'], ['large-3', 'large-2']])
  })
})

describe('which names move on', () => {
  const connection = (value: object) => ({ labels: [], ...value }) as unknown as ConnectionSettings
  const openai = connection({ kind: 'openai-compatible', address: 'https://api.openai.com/v1', key: 'none' })
  const own = connection({ kind: 'openai-compatible', address: 'https://models.example.com/v1', key: 'none' })
  const claude = connection({ kind: 'anthropic', key: { env: 'KEY' } })
  const azure = connection({ kind: 'azure-openai', address: 'https://acme.openai.azure.com', key: { env: 'KEY' } })

  test('one that answers under another name, and where the maker takes that name, it is the one that stays', () => {
    expect(canMove(openai, 'gpt-5.4', 'gpt-5.4-2026-03-05')).toEqual({ by: 'name', stays: 'gpt-5.4-2026-03-05' })
    expect(canMove(claude, 'claude-haiku-4-5', 'claude-haiku-4-5-20251001')).toEqual({ by: 'name', stays: 'claude-haiku-4-5-20251001' })
    // a server of one's own may say a name that it does not take
    expect(canMove(own, 'house', 'llama-3.3-70b')).toEqual({ by: 'name', stays: null })
  })
  test('one that answers under its own name stays, as far as anybody knows, and so does one that nobody has asked', () => {
    expect(canMove(openai, 'gpt-5.4-2026-03-05', 'gpt-5.4-2026-03-05')).toBeNull()
    expect(canMove(claude, 'claude-sonnet-5', null)).toBeNull()
    expect(canMove(openai, 'gpt-5.4', null)).toBeNull()
  })
  test('one that is called "latest" moves, whatever its maker answers', () => {
    for (const name of ['chat-latest', 'mistral-large-latest', 'house:latest', 'latest']) expect([name, canMove(openai, name, name)]).toEqual([name, { by: 'name', stays: null }])
    for (const name of ['latest-news', 'platest']) expect([name, canMove(openai, name, name)]).toEqual([name, null])
  })
  test('a deployment at Azure: a setting there says it, and there is no other name', () => {
    expect(canMove(azure, 'production', 'gpt-4o-2024-08-06')).toEqual({ by: 'deployment', stays: null })
    expect(canMove(azure, 'production', null)).toBeNull()
  })
})
