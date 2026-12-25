/**
 * What the policies can never allow. Cedar decides each call in the Runtime (GTW-2); here only the head of each policy is read, so a call
 * that a condition refuses is not found.
 */
import { closest } from '../expr/problem.ts'
import { placesOf } from '../files/text.ts'
import { canEverAllow, policyHeads, type NamedEntity, type PolicyHead } from '../policy/index.ts'
import { filePath, toolOf, type ProblemPath } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

export function checkRights(known: Known, add: Add): void {
  const { pkg } = known
  const policies: (PolicyHead & { file: string })[] = []
  // With one file that nobody can read, nobody knows what is allowed.
  let isWhole = ![...known.broken].some((file) => file.startsWith('policies/'))
  for (const [id, text] of Object.entries(pkg.policies)) {
    const file = filePath('policies', id)
    const at = placesOf(text)
    const heads = policyHeads(text)
    if (!heads.ok) {
      isWhole = false
      add({ code: 'POLICY_UNREADABLE', file, path: [], spot: at(heads.offset), message: `This is no policy in Cedar. ${heads.message}`, fix: `Correct line ${at(heads.offset).line} of ${file}. A policy looks like this: permit (principal == Agent::"reader", action == Action::"get-invoice", resource);` })
      continue
    }
    policies.push(...heads.policies.map((head) => ({ ...head, file })))
    for (const entity of heads.entities) unknownEntity(file, entity, at(entity.offset))
  }

  function unknownEntity(file: string, { type, id }: NamedEntity, spot: { line: number; column: number }): void {
    const parts = ({ Agent: ['agents'], Workflow: ['workflows'], Action: ['actions', 'reads'] } as const)[type as 'Agent']
    if (!parts || parts.some((part) => known.is(part, id) !== 'absent')) return
    const ids = parts.flatMap((part) => known.ids(part))
    const near = closest(id, ids)
    const word = type === 'Action' ? 'action or read' : type.toLowerCase()
    add({
      code: 'UNKNOWN_NAME', file, path: [], spot,
      message: `There is no ${word} "${id}" in this package, so this policy is about nothing.${near !== null ? ` Did you mean "${near}"?` : ids.length > 0 ? ` There ${ids.length === 1 ? 'is' : 'are'} ${listed(ids)}.` : ''}`,
      fix: near === null ? `Write the name of an ${word} that is there into line ${spot.line} of ${file}, or take this policy out.`.replace('an workflow', 'a workflow') : `Write ${type}::"${near}" into line ${spot.line} of ${file}.`,
    })
  }

  if (!isWhole) return
  const [onlyFile, ...others] = Object.keys(pkg.policies)
  const need = (principal: { type: 'Agent' | 'Workflow'; id: string }, kind: 'action' | 'read', id: string, file: string, path: ProblemPath) => {
    if (known.is(kind === 'action' ? 'actions' : 'reads', id) === 'absent') return
    const { isRefused, forbiddenBy } = canEverAllow(policies, principal, id)
    if (!isRefused) return
    const who = `${principal.type.toLowerCase()} "${principal.id}"`
    const forbid = forbiddenBy === null ? null : policies[forbiddenBy]!
    add({
      code: kind === 'action' ? 'WRITE_WITHOUT_RULE' : 'READ_WITHOUT_RULE', file, path,
      message: forbid ? `A policy in ${forbid.file} always forbids the ${kind} "${id}" for the ${who}.` : `No policy allows the ${kind} "${id}" for the ${who}, so the Runtime refuses it.`,
      fix: forbid
        ? `Give the "forbid" in ${forbid.file} a condition, or take the ${kind} "${id}" out ${HERE}.`
        : `Write into ${filePath('policies', onlyFile !== undefined && others.length === 0 ? onlyFile : principal.id)}: permit (principal == ${principal.type}::"${principal.id}", action == Action::"${id}", resource); or take the ${kind} out ${HERE}.`,
    })
  }
  for (const agent of Object.values(pkg.agents)) {
    agent.tools.forEach((ref, index) => {
      const { kind, id } = toolOf(ref)
      // An action of an agent that only reads is a mistake of its own.
      if (kind === 'read' || (kind === 'action' && agent.mode === 'act')) need({ type: 'Agent', id: agent.id }, kind, id, filePath('agents', agent.id), ['tools', index])
    })
  }
  for (const workflow of Object.values(pkg.workflows)) {
    const said = new Set<string>()
    for (const { step, path } of known.stepsOf(workflow)) {
      if (step.kind !== 'action' && step.kind !== 'read') continue
      const id = step.kind === 'action' ? step.action : step.read
      // One policy repairs all steps that do the same.
      if (said.has(`${step.kind}:${id}`)) continue
      said.add(`${step.kind}:${id}`)
      need({ type: 'Workflow', id: workflow.id }, step.kind, id, filePath('workflows', workflow.id), [...path, step.kind])
    }
  }
}
