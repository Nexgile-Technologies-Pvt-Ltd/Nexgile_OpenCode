/** The tests of the five templates, many at once on a bad day: each ends as it ends alone. Whoever makes a package begins with one of them. */
import { expect, test } from 'bun:test'
import { TEMPLATE_IDS, templateFiles } from '@nexgile/agent-spec/templates'
import { workersFor } from '../../../apps/agent-runtime/src/package-tests/__tests__/template-workers.ts'
import { ManyAtOnce } from './as-tested.ts'

const COPIES = Number(process.env.COPIES ?? 3)
const MINUTE = 60_000

/** Ledgerly takes our key with a POST. To a change without a key, an error 500 is no answer: for five minutes nobody knows, and then a person looks. So none here. */
const FAULTS = {
  GET: [{ fault: 'lost_answer' }, { fault: 'error_500' }, { fault: 'slow', ms: 500 }, { fault: 'limit_429', retry_after: 1 }, { fault: 'limit_429', retry_after: 7 }],
  POST: [{ fault: 'lost_answer' }, { fault: 'late', after_ms: 300 }, { fault: 'error_500' }, { fault: 'limit_429', retry_after: 1 }, { fault: 'limit_429', retry_after: 7 }],
  PATCH: [{ fault: 'lost_answer' }, { fault: 'late', after_ms: 300 }, { fault: 'limit_429', retry_after: 1 }, { fault: 'limit_429', retry_after: 7 }],
} as const

test.each([...TEMPLATE_IDS])('%s', async (id) => {
  const left = { GET: [...FAULTS.GET], POST: [...FAULTS.POST], PATCH: [...FAULTS.PATCH] }
  const many = await ManyAtOnce.open({
    files: await templateFiles(id),
    copies: COPIES,
    script: (pkg) => workersFor([pkg]),
    faultOf: ({ method }) => left[method as keyof typeof left]?.shift() ?? null,
  })
  try {
    await many.playAlone()
    const different = await many.playMany(async () => {
      await many.all.kill(0)
      await many.all.addProgram()
    })
    expect(different).toEqual([])
    // each fault was met, at the first reads and at the first bookings or changes
    expect([left.GET, left.POST.length === 0 || left.PATCH.length === 0]).toEqual([[], true])
    expect((await many.counts()).open).toBe(0)
  } finally {
    await many.close()
  }
}, 10 * MINUTE)
