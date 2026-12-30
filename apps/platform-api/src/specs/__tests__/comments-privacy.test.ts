/** QAL-1, OPS-07: a comment without the mentions of somebody whose account is deleted (specs/comments-privacy.ts). */
import { expect, test } from 'bun:test'
import { commentMention } from '@nexgile/platform-client'
import { withoutMentionsOf } from '../comments-privacy.ts'

const KIM = '0190f0e0-0000-7000-8000-000000000001'
const SAM = '0190f0e0-0000-7000-8000-000000000002'

test('their mentions say "Deleted user", whatever name they had then; those of others stay', () => {
  const body = `${commentMention(KIM, 'Kim Roe')} and ${commentMention(SAM, 'Kim Roe')}: ask ${commentMention(KIM, 'Kim (new)')}, please.\n${commentMention(KIM, '贝克 👩‍💻')}`
  expect(withoutMentionsOf(body, KIM)).toEqual({ body: `@Deleted user and ${commentMention(SAM, 'Kim Roe')}: ask @Deleted user, please.\n@Deleted user`, names: ['Kim Roe', 'Kim (new)', '贝克 👩‍💻'] })
})

test('what is no mention of them stays as it is', () => {
  for (const body of ['', 'Kim Roe decides.', '@Kim Roe decides.', `[Kim Roe](user:${KIM})`, `@[Kim\nRoe](user:${KIM})`, commentMention(SAM, 'Sam'), `@[](user:${KIM})`]) expect(withoutMentionsOf(body, KIM)).toEqual({ body, names: [] })
})

test('a comment that is full of open brackets does not hold the job', () => {
  const body = '@['.repeat(2000)
  const start = performance.now()
  expect(withoutMentionsOf(body, KIM).body).toBe(body)
  expect(performance.now() - start).toBeLessThan(200)
})
