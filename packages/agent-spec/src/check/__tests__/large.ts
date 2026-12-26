/** A package as large as the format allows one workflow to be: 200 steps of every common kind, with the entries that they use. */
import { bytes, good, text } from './helpers.ts'

export function largePackage(): Map<string, Uint8Array> {
  const files = new Map(good('complaints'))
  const like = (path: string, copy: string, from: string, to: string) => files.set(copy, bytes(text(files.get(path)).replaceAll(from, to).replace(/^title: .*$/m, `$& (${copy})`)))
  for (let index = 0; index < 20; index++) {
    like('ontology/actions/mark-invoice.yaml', `ontology/actions/mark-${index}.yaml`, 'id: mark-invoice', `id: mark-${index}`)
    like('ontology/reads/get-invoice.yaml', `ontology/reads/get-${index}.yaml`, 'id: get-invoice', `id: get-${index}`)
    like('ontology/rules/how-to-answer.yaml', `ontology/rules/how-${index}.yaml`, 'id: how-to-answer', `id: how-${index}`)
    like('agents/reader.yaml', `agents/reader-${index}.yaml`, 'id: reader', `id: reader-${index}`)
  }
  files.set('policies/all.cedar', bytes('permit (principal, action, resource);'))
  // eight steps in each part
  const part = (n: number) => `
  - { id: look-${n}, title: Look, kind: read, read: get-${n % 20}, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: read-${n}, title: Read, kind: agent, agent: reader-${n % 20}, with: { customerId: "\${steps.look-${n}.output.customerId}", complaint: "\${input.complaint}" }, retry: { attempts: 2, wait: 10s } }
  - { id: how-${n}, title: Decide, kind: rule, rule: how-${n % 20}, with: { wish: "\${steps.read-${n}.output.wish}", invoices: "\${steps.read-${n}.output.howMany}" } }
  - id: which-${n}
    title: Which
    kind: choose
    branches:
      - id: letter
        title: Letter
        when: \${steps.how-${n}.output.way} == 'letter' and not (\${steps.read-${n}.output.howMany} > ${n % 9})
        steps:
          - id: all-${n}
            title: All
            kind: each
            items: \${steps.read-${n}.output.invoiceIds}
            at_once: 1
            max: 20
            steps:
              - { id: mark-${n}, title: Mark, kind: action, action: mark-${n % 20}, with: { invoiceId: "\${item}" }, on_failure: continue }
    otherwise:
      steps:
        - { id: ask-${n}, title: Ask, kind: ask, to: role:service-lead, question: "Invoice \${input.invoiceId} of \${steps.look-${n}.output.customerId}?", form: [{ id: ok, label: Ok, kind: text, required: true }], deadline: 1h, stand_in: role:service-head }
        - { id: wait-${n}, title: Wait, kind: wait, for: 1h, when: "\${steps.ask-${n}.output.ok} == 'later' or \${steps.look-${n}.output.mark} == 'none'" }`
  files.set('workflows/large.yaml', bytes(`id: large
title: A large workflow
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}" }
triggers: []
input:
  type: object
  properties:
    invoiceId: { type: string, minLength: 1, maxLength: 40 }
    complaint: { type: string, maxLength: 20000 }
  required: [invoiceId, complaint]
steps:${Array.from({ length: 25 }, (_, n) => part(n)).join('')}
deadline: 10d
`))
  return files
}
