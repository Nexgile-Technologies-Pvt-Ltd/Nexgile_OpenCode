/** DOR-1: on its card and in its pane a thread from outside says who started it and where, what came as data, and leads back. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { ThreadIncident } from '../ThreadIncident'
import { ThreadOutside } from '../ThreadOutside'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

const outside = { id: 'o1', door: 'api', from: 'build', person: { id: 'eddie', name: 'Eddie Editor' }, text: 'The nightly build fails in cart.test.ts' }
const shown = (over: Partial<NonNullable<ThreadRecord['outside']>> | null) => {
  const markup = renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThreadOutside thread={over ? { outside: { ...outside, ...over } } : {}} /></I18nextProvider>)
  return { markup, text: markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() }
}

describe('ThreadOutside', () => {
  test('is nothing for a thread that was started in the app', () => {
    expect(shown(null).markup).toBe('')
  })

  test('says who started it with what, and the words as data', () => {
    expect(shown({}).text).toBe('Started through the API with the token “build” of Eddie Editor What came from outside, as data The nightly build fails in cart.test.ts')
  })

  test('leads back only to a page of the web', () => {
    expect(shown({ url: 'https://ci.example.test/runs/7' }).text).toEndWith('Where it came from')
    for (const url of ['javascript:alert(1)', 'not an address']) expect(shown({ url }).markup).not.toContain('thread-outside-link')
  })

  test('shows words as they were written: nothing in them becomes a page, a link or a format', () => {
    const { markup } = shown({ text: '<img src=x onerror=alert(1)> **bold** [here](https://example.test) `code`' })
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt; **bold** [here](https://example.test) `code`')
    expect(markup).not.toMatch(/<img|<a |<strong|<code/)
  })

  test('long words are cut to three lines with Show more, short ones are not', () => {
    for (const text of ['a '.repeat(150), 'one\ntwo\nthree\nfour']) {
      expect(shown({ text }).markup).toContain('line-clamp-3')
      expect(shown({ text }).text).toEndWith('Show more')
    }
    expect(shown({ text: 'one\ntwo\nthree' }).markup).not.toContain('line-clamp-3')
  })

  test('no empty box when no words came', () => {
    expect(shown({ text: '  ' }).text).toBe('Started through the API with the token “build” of Eddie Editor')
  })

  test('the card and the pane of a thread both show it', () => {
    for (const file of ['ThreadPane.tsx', 'ProjectThreadsTabs.tsx']) expect(readFileSync(join(import.meta.dir, '..', file), 'utf-8')).toContain('<ThreadOutside thread={thread} />')
  })
})

describe('ThreadIncident (AUT-6)', () => {
  const fact = (text: string, url?: string) => ({ text, source: { name: 'log of checkout', ...(url && { url }) } })
  const incident = {
    title: 'Checkout answers 500 since 3:02', found: true, summary: 'Each request opens a connection.', doNow: 'Take #209 back.', notLooked: [], times: [], later: [],
    causes: [{ what: '#209 opens a connection for each request', kind: 'code' as const, change: { name: '#209', url: 'https://github.example/acme/shop/pull/209' }, speaksFor: [fact('10,000 of 10,000 connections', 'https://grafana.example/x')], speaksAgainst: [] }],
  }
  const markupOf = (over: Partial<typeof incident> | null) =>
    renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThreadIncident thread={{ outside: { ...outside, door: 'alert', ...(over && { incident: { ...incident, ...over } }) } }} /></I18nextProvider>)

  test('is nothing before the thread has a report, and for every other thread', () => {
    expect(markupOf(null)).toBe('')
    expect(renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThreadIncident thread={{}} /></I18nextProvider>)).toBe('')
  })
  test('says the most likely cause and what to do now, or that the cause is not known', () => {
    expect(markupOf({}).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')).toContain('Most likely: Each request opens a connection. What to do now: Take #209 back. Show the possible causes')
    expect(markupOf({ found: false })).toContain('The cause is not known.')
    expect(markupOf({ causes: [] })).not.toContain('thread-incident-more')
  })
  test('the words of a log are text and nothing else', () => {
    const markup = markupOf({ summary: '<img src=x onerror=alert(1)> [here](https://example.test) drop the table' })
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt; [here](https://example.test) drop the table')
    expect(markup).not.toMatch(/<img|<a /)
  })
})
