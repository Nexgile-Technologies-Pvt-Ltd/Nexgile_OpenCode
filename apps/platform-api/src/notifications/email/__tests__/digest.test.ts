/** Digests (PLT-12 step 9): up to 20 items, then "and N more"; one subject with the count. */
import { describe, expect, test } from 'bun:test'
import type { NotificationType } from '../../catalogue.ts'
import { DIGEST_MAX_ITEMS, renderDigest } from '../templates/index.ts'
import { emailTranslator, type RenderContext } from '../templates/layout.ts'
import { SAMPLE_ORG, SAMPLE_PAYLOADS, SAMPLE_PUBLIC_URL } from '../templates/samples.ts'

const ctx: RenderContext = { t: emailTranslator(), publicUrl: SAMPLE_PUBLIC_URL, orgName: SAMPLE_ORG.name, orgSlug: SAMPLE_ORG.slug, personal: false, detail: 'full', preferencesPath: '/account/notifications', unsubscribeUrl: null, unsubscribeAllUrl: null }
const finished = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'thread.finished' as NotificationType, data: { ...SAMPLE_PAYLOADS['thread.finished'], title: `Thread ${i + 1}` } }))

describe('renderDigest', () => {
  test('25 items: 20 lines, "and 5 more", the count in the subject, one link to the inbox', () => {
    const e = renderDigest(finished(25), ctx)
    expect(DIGEST_MAX_ITEMS).toBe(20)
    expect(e.subject).toBe('25 updates in Acme Robotics')
    expect(e.text.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(20)
    expect(e.text).toContain('- The agent finished: Thread 20')
    expect(e.text).not.toContain('Thread 21')
    expect(e.text).toContain('and 5 more')
    expect((e.html.match(/<li /g) ?? []).length).toBe(20)
    expect(e.text).toContain(`Open your inbox: ${SAMPLE_PUBLIC_URL}/inbox`)
  })

  test('the singular subject; exactly 20 items have no "more" line; mixed types each read as their own subject', () => {
    expect(renderDigest(finished(1), ctx).subject).toBe('1 update in Acme Robotics')
    expect(renderDigest(finished(20), ctx).text).not.toContain('more')
    const mixed = renderDigest(
      [
        { type: 'member.joined', data: SAMPLE_PAYLOADS['member.joined'] },
        { type: 'thread.turn_finished', data: SAMPLE_PAYLOADS['thread.turn_finished'] },
      ],
      ctx,
    )
    expect(mixed.text).toContain('- Alex Kim joined Acme Robotics')
    expect(mixed.text).toContain('- The agent finished a turn: Fix the flaky sign-in test')
  })

  test('minimal detail lists items without thread titles; an empty digest is refused', () => {
    const e = renderDigest(finished(3), { ...ctx, detail: 'minimal' })
    expect(e.text).not.toContain('Thread 1')
    expect(e.text).toContain('- The agent finished in Acme Robotics')
    expect(() => renderDigest([], ctx)).toThrow('at least one item')
  })
})
