/** DFT-5: why somebody looks after a page, and who is not told. Choosing somebody runs in the browser (`e2e/specs/specs-differences-people.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import type { LookedAfter } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, render } from '../../__tests__/fixtures'
import { formatDate } from '../../../format'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { LooksAfterThis, whyWords, type LooksAfterThisProps } from '../LooksAfterThis'
import { personProblem } from '../PersonForm'
import { ADAM, OLIVIA } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const AT = '2026-12-03T10:00:00.000Z'
const DAY = formatDate(AT)
const why = (o: Partial<LookedAfter>, me: string | null = null) => whyWords({ person: ADAM, why: 'chosen', at: AT, by: OLIVIA, ...o }, me, t)

describe('why it is them', () => {
  test('chosen, by whom', () => {
    expect(why({})).toBe(`chosen by Olivia Owner on ${DAY}`)
    expect(why({}, OLIVIA.userId)).toBe(`chosen by you on ${DAY}`)
    expect(why({ by: null })).toBe(`chosen on ${DAY}`)
    expect(why({ by: { userId: null, name: null } })).toBe(`chosen by Unnamed member on ${DAY}`)
  })

  test('by the rule', () => {
    expect(why({ why: 'agreed', by: null })).toBe(`agreed to this page on ${DAY}`)
    expect(why({ why: 'made', by: null })).toBe(`made this page on ${DAY}`)
    expect(why({ why: 'drift_settings', at: null, by: null })).toBe('the drift checks of the project run in their name')
    expect(why({ why: 'drift_settings', at: null, by: null }, ADAM.userId)).toBe('the drift checks of the project run in your name')
    expect(why({ person: null, why: null, at: null, by: null })).toBe('')
  })
})

describe('a choice that is refused', () => {
  const refused = (path: string) => personProblem({ status: 400, code: 'validation_failed', message: 'x', details: [{ path, message: 'x' }] }).key

  test('who was chosen may not answer any more: said so, not that the text is wrong', () => {
    expect(en(refused('body.userId'))).toBe('This person cannot answer in this project any more. Choose somebody else.')
    expect(refused('body.words')).toBe('specs.project.errors.invalidText')
  })
})

describe('who is asked for it', () => {
  const calls: string[] = []
  const client = { call: (name: string) => (calls.push(name), new Promise(() => {})), events: () => ({ close() {} }) } as unknown as SpecsClient
  const line = (project: Partial<LooksAfterThisProps['project']>) => render(<LooksAfterThis client={client} orgId={ORG_ID} project={{ id: PROJECT_ID, ...project } as LooksAfterThisProps['project']} documentId={PROJECT_ID} />)

  test('a member of the project, but neither a guest nor somebody of a part of it', () => {
    expect(line({})).toContain('data-looks-after="loading"')
    expect(line({ guest: true })).toBe('')
    expect(line({ areas: [] as never })).toBe('')
  })
})
