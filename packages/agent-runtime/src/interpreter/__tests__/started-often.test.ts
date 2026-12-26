import { describe, expect, test } from 'bun:test'
import { checkedWorkflow } from '../checked.ts'
import { packageWith, workflowFile } from './made-up.ts'

/** `a0` starts `a1` in two steps, and so on. A package may have a hundred of them, and what the last one says is then asked 2^99 times. */
const chain = (last: string, count = 60) => packageWith(...Array.from({ length: count }, (_, index) => workflowFile(`a${index}`, index === count - 1
  ? last
  : ['one', 'two'].map(id => `- { id: ${id}, title: ${id}, kind: workflow, workflow: a${index + 1} }`).join('\n'))))
const LOOK = '- { id: last, title: Last, kind: read, read: get-invoice, with: { invoiceId: "1" } }'
const ACT = '- { id: last, title: Last, kind: action, action: book-refund, with: { invoiceId: "1", amount: "1.00" }, on_failure: continue }'
const FAIL = '- { id: last, title: Last, kind: end, state: failed, result: refused }'

describe('a workflow that many steps start is looked at once', () => {
  const asked = (last: string) => {
    const pkg = chain(last)
    const checked = checkedWorkflow(pkg, 'a0')
    return { canAct: checked.canAct('a0'), canStop: checked.canStop(pkg.workflows.a0!.steps[1]!) }
  }

  test('whether it can change something', () => {
    expect(asked(LOOK)).toEqual({ canAct: false, canStop: false })
    expect(asked(ACT)).toEqual({ canAct: true, canStop: false })
  })
  test('whether the run can stop in it', () => {
    expect(asked(FAIL)).toEqual({ canAct: false, canStop: true })
  })
})
