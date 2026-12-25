/** Two versions of the refund example (packages/agent-spec/fixtures/v1/refund) for the tests of the comparison page, also those in a browser. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const REFUND = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1/refund')

export type TextFiles = Record<string, string>

export const refund = (): TextFiles => Object.fromEntries(readdirSync(REFUND, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
  const path = join(entry.parentPath, entry.name)
  return [relative(REFUND, path).replaceAll('\\', '/'), readFileSync(path, 'utf8')]
}))

/** The same files with other words in one of them. Every word must be there once. */
export function change(files: TextFiles, path: string, ...words: [from: string, to: string][]): TextFiles {
  let text = files[path]
  if (text === undefined) throw new Error(`There is no file ${path}`)
  for (const [from, to] of words) {
    if (text.split(from).length !== 2) throw new Error(`"${from}" is there ${text.split(from).length - 1} times in ${path}`)
    text = text.replace(from, () => to)
  }
  return { ...files, [path]: text }
}

export const WORKFLOW = 'workflows/refund.yaml'
export const ACTION = 'ontology/actions/book-refund.yaml'
export const AGENT = 'agents/letter-reader.yaml'

export const raisedLimit = (files: TextFiles): TextFiles => change(files, ACTION, ['max: "5000.00"', 'max: "8000.00"'])

/** In the workflow: a new step, a deleted one with a title of its own, one with another question, and one that went to another place. */
export const otherSteps = (files: TextFiles): TextFiles => change(files, WORKFLOW,
  ['  - id: allowed\n', '  - id: cool-down\n    title: Wait a moment\n    kind: wait\n    for: 5m\n\n  - id: allowed\n'],
  ['          - id: booked\n            title: The refund is booked\n            kind: end\n            result: booked\n            message: You get ${steps.read-letter.output.amount} euros back.\n', ''],
  ['What happens now?\n                  form', 'Shall we try it again?\n                  form'],
)
/** `invoice` stands before `read-letter`. */
export function moved(files: TextFiles): TextFiles {
  const step = '  - id: invoice\n    title: Look at the invoice\n    kind: read\n    read: get-invoice\n    with:\n      invoiceId: ${input.invoiceId}\n\n'
  return change(files, WORKFLOW, [step, ''], ['steps:\n  - id: read-letter\n', `steps:\n${step}  - id: read-letter\n`])
}

/**
 * 30 changes of many kinds, as a team makes them in a month, and one of them is the raised limit. For the test in a browser, and for a
 * person from finance who tries to find it (apps/web/e2e/scripts/thirty-changes.ts).
 */
export function thirtyChanges(files: TextFiles): TextFiles {
  let next = raisedLimit(files)
  next = change(next, 'agent-package.yaml', ['version: "1.0.0"', 'version: "1.1.0"'])
  next = change(next, 'connections.yaml', ['title: Ledgerly, the finance system', 'title: Ledgerly, our finance system'])
  next = change(next, 'models.yaml', ['Reads letters and fills in a form.', 'Reads letters in German and English, and fills in a form.'])
  next = change(next, AGENT, ['Reads the letter of the customer', 'Reads what the customer writes'], ['the reason in one word', 'the reason in one or two words'], ['[broken, late, wrong-item, other]', '[broken, late, wrong-item, too-small, other]'],
    ['amount: "0.20"', 'amount: "0.30"'], ['max_model_calls: 8', 'max_model_calls: 10'], ['timeout: 5m', 'timeout: 8m'])
  next = change(next, 'skills/refund-letters/SKILL.md', ['- "Take 20 euros off" means a part. Write "20.00".', '- "Take 20 euros off" means a part. Write "20.00".\n- "Half of it" means 50 percent of the invoice.'])
  next = change(next, 'ontology/objects/invoice.yaml', ['title: Number of the customer', 'title: Customer number'], ['What a customer has to pay, or has paid.', 'What a customer has to pay, has paid, or got back.'])
  next = change(next, 'ontology/rules/refund-allowed.yaml', ['Finance decides about more than 5000 euros.', 'Finance decides about large refunds.'], ['There is nothing to give back.', 'The invoice was not paid.'], ['place: page 2', 'place: page 3'])
  next = change(next, 'ontology/reads/get-invoice.yaml', ['title: Read an invoice', 'title: Look an invoice up'])
  next = change(next, WORKFLOW, ['title: Read the letter', 'title: Read what the customer wants'], ['attempts: 2, wait: 10s', 'attempts: 3, wait: 30s'], ['title: The refund is allowed', 'title: Allowed'], ['deadline: 48h', 'deadline: 24h'],
    ['label: What happens now?', 'label: What shall we do?'], ['max_length: 1000', 'max_length: 2000'], ['keep: 30d', 'keep: 60d'], ['at_once: 10', 'at_once: 20'], ['title: No refund', 'title: The customer gets nothing'], ['deadline: 10d', 'deadline: 7d'])
  next = change(next, 'tests/small-refund.yaml', ['The lamp arrived broken. I want my money back.', 'The lamp came broken. Please give me my money back.'], ['amount: "120.00"', 'amount: "80.00"'])
  return next
}
