/** Work with the access of a person, or that tells a system who the person is, needs somebody for whom it is done, and only a person who starts a run can be that (docs/agents/person-access.md). */
import { personNeedOf } from '../changes/person-need.ts'
import { filePath } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

const COMES_BY = { api: 'a program', event: 'an event', app: 'a ready connection', schedule: 'the clock' } as const

export function checkPeople({ pkg }: Known, add: Add): void {
  for (const workflow of Object.values(pkg.workflows)) {
    const alone = workflow.triggers.flatMap(({ id, kind }, index) => (kind === 'manual' ? [] : [{ id, kind, index }]))
    const need = alone.length > 0 ? personNeedOf(pkg, workflow.id) : null
    if (!need) continue
    const [systems, actions, questions, named] = [need.connections, need.limits, need.questions ?? [], need.named ?? []].map((all) => all.map(({ id }) => id)) as [string[], string[], string[], string[]]
    const why = [...(systems.length > 0 ? [`uses ${listed(systems, 5)} with the access of a person`] : []), ...(actions.length > 0 ? [`has a limit for each person in ${listed(actions, 5)}`] : []), ...(questions.length > 0 ? [`asks ${listed(questions, 5)}, which answers with the rows that a person may see`] : []), ...(named.length > 0 ? [`tells in ${listed(named, 5)} for whom it works`] : [])].join(' and ')
    const instead = [...(systems.length > 0 ? [`write "access: itself" for ${listed(systems, 5)} in ${filePath('connections')}, where an account of the agents may do the work`] : []), ...(actions.length > 0 ? [`give ${listed(actions, 5)} a limit for the agent, the workflow or the area`] : []), ...(questions.length > 0 ? [`read what the workflow needs with a "query" in place of ${listed(questions, 5)}`] : []), ...(named.length > 0 ? [`give ${listed(named, 5)} the person in a field of the input, where the start knows them`] : [])].join(', and ')
    for (const { id, kind, index } of alone) {
      add({
        code: 'START_WITHOUT_PERSON', file: filePath('workflows', workflow.id), path: ['triggers', index],
        message: `The workflow "${workflow.id}" ${why}. The start "${id}" comes from ${COMES_BY[kind]} and names nobody, so what needs a person is refused there.`,
        fix: `Take the start "${id}" out ${HERE}, so that a person starts it, or ${instead}.`,
      })
    }
  }
}
