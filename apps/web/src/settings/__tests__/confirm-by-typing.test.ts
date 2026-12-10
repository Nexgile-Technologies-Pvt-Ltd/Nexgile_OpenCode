/**
 * WEB-07 step 1: `ConfirmByTyping` enables its button only when the typed text is the expected text exactly (the
 * organisation's URL name, an installation's account login, a secret's name): case, spaces and look-alike characters
 * all count, and an empty expectation never matches.
 */
import { describe, expect, test } from 'bun:test'
import { confirmMatches } from '../components/confirm-by-typing'

describe('confirmMatches', () => {
  test('the exact text matches', () => {
    expect(confirmMatches('acme-dev', 'acme-dev')).toBe(true)
    expect(confirmMatches('DEPLOY_TOKEN', 'DEPLOY_TOKEN')).toBe(true)
  })

  test('nothing typed, or part of it, does not', () => {
    expect(confirmMatches('', 'acme-dev')).toBe(false)
    expect(confirmMatches('acme', 'acme-dev')).toBe(false)
    expect(confirmMatches('acme-dev-', 'acme-dev')).toBe(false)
  })

  test('case counts', () => {
    expect(confirmMatches('Acme-Dev', 'acme-dev')).toBe(false)
    expect(confirmMatches('deploy_token', 'DEPLOY_TOKEN')).toBe(false)
  })

  test('spaces are not trimmed: a slug with a trailing or leading space is not the slug', () => {
    expect(confirmMatches('acme-dev ', 'acme-dev')).toBe(false)
    expect(confirmMatches(' acme-dev', 'acme-dev')).toBe(false)
    expect(confirmMatches('acme-dev\n', 'acme-dev')).toBe(false)
  })

  test('look-alike characters do not match (Cyrillic а, a non-breaking hyphen, a full-width letter)', () => {
    expect(confirmMatches('аcme-dev', 'acme-dev')).toBe(false)
    expect(confirmMatches('acme‑dev', 'acme-dev')).toBe(false)
    expect(confirmMatches('ａcme-dev', 'acme-dev')).toBe(false)
  })

  test('an empty expectation never matches, not even an empty text', () => {
    expect(confirmMatches('', '')).toBe(false)
    expect(confirmMatches('x', '')).toBe(false)
  })

  test('non-ASCII expectations match only themselves', () => {
    expect(confirmMatches('équipe-été', 'équipe-été')).toBe(true)
    // The same letters composed differently (e + combining accent) are different text
    expect(confirmMatches('équipe-été', 'équipe-été')).toBe(false)
  })
})
