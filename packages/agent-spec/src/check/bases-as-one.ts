/**
 * Connections that search in several knowledge bases as in one (docs/agents/knowledge-bases.md, "Several bases as one"). A search is all that they can do: a document is
 * kept in one base, and the facts of a base know only its own things.
 */
import { type BasesAsOne, basesAsOne, filePath, type PackageTest, type Read, TestBaseDocumentsSchema } from '../schema/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'

const groupOf = (known: Known, name: string): BasesAsOne | null => {
  const connections = known.pkg.connections?.connections ?? {}
  return Object.hasOwn(connections, name) ? basesAsOne(connections[name]!) : null
}
const sayGroup = (group: BasesAsOne): string => ('label' in group ? `all knowledge bases with the label "${group.label}"` : `${group.bases.length} knowledge bases as one`)

export function checkBasesAsOne(known: Known, add: Add): void {
  for (const read of Object.values(known.pkg.reads)) checkRead(known, read, add)
  for (const workflow of Object.values(known.pkg.workflows)) {
    for (const { step, path } of known.stepsOf(workflow)) {
      const group = step.kind === 'keep-in-knowledge' ? groupOf(known, step.connection) : null
      if (step.kind !== 'keep-in-knowledge' || group === null) continue
      add({
        code: 'WRONG_CONNECTION', file: filePath('workflows', workflow.id), path: [...path, 'connection'],
        message: `The connection "${step.connection}" searches in ${sayGroup(group)}, and a step "keep-in-knowledge" keeps a document in one base.`,
        fix: `Name a connection ${HERE} that says which base it is ("base: refund-rules"), or add one to connections.yaml.`,
      })
    }
  }
  for (const test of Object.values(known.pkg.tests)) checkTest(known, test, add)
}

function checkRead(known: Known, { id, connection, call }: Read, add: Add): void {
  const group = 'ask_facts' in call ? groupOf(known, connection) : null
  if (group === null) return
  add({
    code: 'WRONG_CONNECTION', file: filePath('reads', id), path: ['connection'],
    message: `The connection "${connection}" searches in ${sayGroup(group)}, and a question over facts goes to one base.`,
    fix: `Name a connection ${HERE} that says which base it is ("base: parts-list"), or write "search" into "call".`,
  })
}

/** In which of the bases a document of a test stands. */
function checkTest(known: Known, { id, start = {} }: PackageTest, add: Add): void {
  for (const [name, value] of Object.entries(start)) {
    if (known.connection(name)?.kind !== 'knowledge') continue
    const documents = TestBaseDocumentsSchema.safeParse(value)
    if (!documents.success) continue
    const group = groupOf(known, name)
    for (const [index, { base }] of documents.data.entries()) {
      if (base === undefined || (group !== null && ('label' in group || group.bases.includes(base)))) continue
      add({
        code: 'WRONG_CONNECTION', file: filePath('tests', id), path: ['start', name, index, 'base'],
        message: group === null ? `The connection "${name}" leads to one knowledge base, so a document does not say in which one it stands.` : `The connection "${name}" does not search in a knowledge base "${base}".`,
        fix: group === null ? `Take out "base" ${HERE}.` : `Write one of these ${HERE}: ${'bases' in group ? group.bases.join(', ') : ''}. Or add "${base}" to "bases" of the connection.`,
      })
    }
  }
}
