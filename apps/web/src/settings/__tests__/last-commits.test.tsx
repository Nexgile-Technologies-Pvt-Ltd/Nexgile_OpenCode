/**
 * PRQ-6: the last commits of the organisation's agents (`LastCommitsPanel.tsx`): whose name stands on each, why it is our bot's, and a
 * link to the chat for whoever may open it.
 */
import { describe, expect, test } from 'bun:test'
import { createElement, Fragment } from 'react'
import { AgentCommit, COMMIT_BOT_REASONS, COMMIT_SIGNATURES, SIGNATURE_DOUBTS } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { authorWords, commitColumns } from '../LastCommitsPanel'

const NOW = Date.parse('2026-12-31T12:00:00.000Z')
const SHA = '9f3ab21c5d6e7f8091a2b3c4d5e6f708192a3b4c'
const t = (key: string, values?: Record<string, string>) => en(key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => values?.[name] ?? '?')
const commit = (over: Partial<AgentCommit> = {}): AgentCommit => AgentCommit.parse({
  id: '0199c0de-0000-7000-8000-000000000001',
  sha: SHA,
  url: `https://github.com/acme/shop/commit/${SHA}`,
  repository: 'acme/shop',
  committedAt: '2026-12-31T11:55:00.000Z',
  as: 'person',
  why: null,
  person: { id: '0199c0de-0000-7000-8000-000000000002', name: 'Eddie Editor' },
  workspace: { id: '0199c0de-0000-7000-8000-000000000003', name: 'Checkout' },
  chat: { sessionId: 'chat/1', title: 'Voucher makes the total 0.00' },
  ...over,
})
const row = (one: AgentCommit, isSigning = false) => render(createElement(Fragment, null, commitColumns('acme-dev', NOW, t, isSigning).map(column => createElement('div', { key: column.key }, column.cell(one)))))

describe('a row of the last commits', () => {
  test('has the chat with its link, the commit with its page, and the person', () => {
    const html = row(commit())
    expect(textOf(html)).toContain('Voucher makes the total 0.00')
    expect(textOf(html)).toContain('acme/shop')
    expect(textOf(html)).toContain('9f3ab21')
    expect(textOf(html)).toContain('Eddie Editor')
    expect(html).toContain(`href="https://github.com/acme/shop/commit/${SHA}" target="_blank" rel="noreferrer"`)
    expect(html).toContain('href="/o/acme-dev/')
    expect(html).toContain('route=allSessions%2Fsession%2Fchat%2F1"')
    expect(html).toContain('data-commit-author="person"')
  })

  test('says of our bot why it is ours, in words for every reason', () => {
    expect(textOf(row(commit({ as: 'bot', why: 'schedule', person: null, chat: { sessionId: 'n', title: 'Nightly: raise versions' } })))).toMatch(/Nightly: raise versions \(a schedule, so no person\).*Nexgile bot/)
    const words = COMMIT_BOT_REASONS.map(why => /data-commit-why="[^"]*"> \(([^)]*)\)/.exec(row(commit({ as: 'bot', why, person: null })))?.[1])
    expect(words.every(Boolean)).toBe(true)
    expect(new Set(words).size).toBe(COMMIT_BOT_REASONS.length)
  })

  test('names nobody who is gone, and the person beside our bot', () => {
    expect(authorWords(commit({ person: null }), t)).toBe('Somebody who left')
    expect(authorWords(commit({ as: 'bot_with_person' }), t)).toBe('Nexgile bot, Eddie Editor beside it')
    expect(authorWords(commit({ as: 'bot_with_person', person: null }), t)).toBe('Nexgile bot')
  })

  test('has no link where the reader may not open the chat, or nobody knows the page', () => {
    const html = row(commit({ chat: null, url: null }))
    expect(html).not.toContain('<a ')
    expect(textOf(html)).toContain('A chat in Checkout')
    expect(textOf(html)).toContain('9f3ab21')
    // a chat without a name still has its link
    expect(row(commit({ chat: { sessionId: 'c', title: null } }))).toMatch(/<a [^>]*data-commit-chat=""[^>]*>A chat in Checkout/)
  })

  test('shows words as text', () => {
    const html = row(commit({ chat: { sessionId: 'c', title: '<img src=x onerror=alert(1)>' }, person: { id: '0199c0de-0000-7000-8000-000000000002', name: '<b>E</b>' } }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
  })

  test('says how it stands with its signature, and why a server does not call it verified, only while commits are signed (PRQ-7)', () => {
    const last = (key: string) => en(`web.settings.git.lastCommits.${key}`)
    expect(commitColumns('acme-dev', NOW, t).map(column => column.key)).toEqual(['chat', 'commit', 'author'])
    expect(commitColumns('acme-dev', NOW, t, true).map(column => column.header)).toEqual(['Thread', 'Commit', 'Author', 'Signed'])
    expect(row(commit({ signature: 'verified' }))).not.toContain('data-signed')
    const said = COMMIT_SIGNATURES.map(signature => /data-signed="([^"]+)">([^<]+)</.exec(row(commit({ signature, doubt: null }), true))!.slice(1))
    expect(said).toEqual([['signed', 'Signed'], ['verified', 'Verified'], ['unverified', 'Not verified']])
    // one of before the key, and one that somebody made without it
    expect(textOf(row(commit({ signature: null }), true))).toContain(last('signature.none'))
    for (const doubt of SIGNATURE_DOUBTS) expect(row(commit({ signature: 'unverified', doubt }), true)).toContain(`data-commit-doubt="${doubt}"`)
    expect(row(commit({ signature: 'verified', doubt: null }), true)).not.toContain('data-commit-doubt')
  })
})
