import { describe, expect, test } from 'bun:test'
import type { ImpactStart } from '@nexgile/platform-client'
import { startsText } from '../tools/get-spec-impact.ts'

const start = (name: string, ref: string | null, state: ImpactStart['state'] = 'found'): Pick<ImpactStart, 'name' | 'state' | 'rule'> => ({
  name,
  state,
  rule: ref === null ? null : { ref, text: 'The limiter counts each query.', feature: 'Limits', changed: false },
})

describe('what an impact report starts from, in words for an agent', () => {
  test('names a file once, with every rule that rests on it', () => {
    const starts = [start('pkg/limiter/query.go', 'REQ-LIM-001'), start('pkg/limiter/query.go', 'REQ-LIM-002'), start('pkg/costs/api.go', 'REQ-TCR-001'), start('pkg/limiter/query.go', 'REQ-LIM-001')]
    expect(startsText(starts, 4)).toBe('It starts from 4: pkg/limiter/query.go (REQ-LIM-001, REQ-LIM-002); pkg/costs/api.go (REQ-TCR-001)')
  })

  test('says of a name that the code does not have that it was not found', () => {
    expect(startsText([start('pkg/warnings/mail.go', null, 'not_found'), start('Tenant', null)], 2)).toBe('It starts from 2: pkg/warnings/mail.go (not found); Tenant')
  })
})
