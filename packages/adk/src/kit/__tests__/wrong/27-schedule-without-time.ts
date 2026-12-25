/** Wrong on purpose. A workflow that starts by the clock says when. */
import { workflow } from '@nexgile/adk'

export const wrong = workflow(
  'wrong',
  {
    timeZone: 'UTC',
    case: { key: ({ input }) => input.invoiceId },
    // tsc: TS2322 Property 'cron' is missing in type
    triggers: [{ id: 'at-night', kind: 'schedule', input: { invoiceId: 'all' } }],
    input: { invoiceId: 'text' },
    deadline: '1d',
  },
  (w) => {
    w.end('done')
  },
)
