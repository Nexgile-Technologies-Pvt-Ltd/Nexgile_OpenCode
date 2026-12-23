/** SRC-13 on the web: the address of a project for forwarded emails, who sees which buttons, and why something did not work. */
import { describe, expect, test } from 'bun:test'
import type { KnowledgeMailAddressResult } from '@nexgile/platform-client'
import { PlatformApiError } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { MailAddress, MailAddressCard, mailProblem, type MailAddressCardProps } from '../MailAddress'

const MAIL: KnowledgeMailAddressResult['mail'] = { address: 'shop-qwmznxbvkdjf@in.nexgile.test', createdAt: '2026-12-23T09:00:00.000Z', createdBy: null }
const none = () => undefined
const card = (over: Partial<MailAddressCardProps> = {}) => render(<MailAddressCard found={{ mail: MAIL, canChange: true }} busy={false} said="" problem={null} onMake={none} onAsk={none} {...over} />)
const has = (html: string) => ['make', 'change', 'remove'].filter((what) => html.includes(`data-knowledge-mail-${what}=`))

describe('the address of a project', () => {
  test('a project without one: whoever may add files makes it', () => {
    for (const canChange of [true, false]) {
      const html = card({ found: { mail: null, canChange } })
      expect(has(html)).toEqual(['make'])
      expect(textOf(html)).toContain('Give this project an address of its own.')
      expect(html).not.toContain('@')
    }
    expect(card({ found: { mail: null, canChange: false }, busy: true })).toContain('disabled')
  })

  test('the address whole, to select and to copy, with who can send and how many', () => {
    const html = card()
    expect(html).toContain('select-all')
    expect(html).toContain(MAIL.address)
    expect(html).toContain('aria-label="Copy: Address"')
    const text = textOf(html)
    expect(text).toContain('from the email address of their account')
    expect(text).toContain('up to 50 emails a day')
    expect(text).not.toContain('Only the project')
  })

  test('an Owner or Admin changes it or takes it away; an Editor reads who can', () => {
    expect(has(card())).toEqual(['change', 'remove'])
    const editor = card({ found: { mail: MAIL, canChange: false } })
    expect(has(editor)).toEqual([])
    expect(textOf(editor)).toContain('Only the project\'s Owners and Admins can change the address.')
  })

  test('what changed is said to a screen reader, and a refusal is shown', () => {
    expect(card({ said: 'The project has another address now.' })).toMatch(/role="status"[^>]*>The project has another address now\./)
    const failed = card({ found: null, problem: { key: 'specs.knowledge.mail.disabled' }, onRetry: none })
    expect(textOf(failed)).toContain('Forwarded emails are turned off here.')
    expect(has(failed)).toEqual([])
  })

  test('nothing is there while the switch is off or not known yet', () => {
    expect(render(<MailAddress orgId="o" projectId="p" client={{ call: () => Promise.reject(new Error('not asked')) }} />)).toBe('')
  })
})

test('why it did not work', () => {
  const error = (status: number, code: 'feature_disabled' | 'conflict' | 'forbidden') => new PlatformApiError({ status, code, message: 'x' })
  expect(en(mailProblem(error(403, 'feature_disabled')).key)).toBe('Forwarded emails are turned off here.')
  for (const e of [error(409, 'conflict'), error(403, 'forbidden')]) expect(en(mailProblem(e).key)).not.toBe(mailProblem(e).key)
})
