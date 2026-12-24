/**
 * What the API contracts worker does with a task (DSI-1, `contract-worker.ts`), without the worker: checks a contract,
 * lists its routes, writes one out and finds a component. The rules are those of platform-api (`@nexgile/spec-model/contracts`). Nothing
 * is fetched: a contract gets the texts it refers to with the task.
 */
import { checkContract } from '@nexgile/spec-model/contracts/check'
import { contractFindings } from '@nexgile/spec-model/contracts/findings'
import { contractPlaces } from '@nexgile/spec-model/contracts/places'
import { contractFilesIn } from '@nexgile/spec-model/contracts/refs'
import { readContract, type ContractSource } from '@nexgile/spec-model/contracts/source'
import { contractOutline, contractRoute } from '@nexgile/spec-model/contracts/view'
import type { ContractTask, ContractTaskResult, ContractTexts } from './worker-client'

/** The last text's reading is kept: the reading view asks for one route after another of the same text. */
let last: { text: string; source: ContractSource } | null = null
/** What each other contract refers to, by its path, for the text it was read from. */
const refersTo = new Map<string, { text: string; files: string[] }>()

function sourceOf(text: string): ContractSource {
  if (last?.text !== text) last = { text, source: readContract(text) }
  return last.source
}

/** The files the contract or one of the others refers to that did not come with the request. */
function missing({ path, others }: ContractTexts, source: ContractSource): string[] {
  const have = new Set([path, ...others.map(([other]) => other)])
  const wanted = new Set(contractFilesIn(path, source))
  for (const [other, text] of others) {
    let known = refersTo.get(other)
    if (known?.text !== text) refersTo.set(other, (known = { text, files: contractFilesIn(other, readContract(text)) }))
    for (const file of known.files) wanted.add(file)
  }
  for (const other of [...refersTo.keys()]) if (!have.has(other)) refersTo.delete(other)
  return [...wanted].filter((file) => !have.has(file))
}

export function runContractTask(task: ContractTask): ContractTaskResult<ContractTask> {
  switch (task.task) {
    case 'check': {
      const { source, problems, omitted } = checkContract(task.path, task.text, new Map(task.others))
      last = { text: task.text, source }
      return { findings: contractFindings(task.name, problems), omitted, missing: missing(task, source) }
    }
    case 'outline': {
      const source = sourceOf(task.text)
      return { outline: contractOutline(task.path, source, new Map(task.others)), missing: missing(task, source) }
    }
    case 'route':
      return contractRoute(task.path, sourceOf(task.text), task.route, new Map(task.others))
    case 'component': {
      const { components } = contractPlaces(task.text)
      return components.flatMap(({ kind, places }) => places.filter((place) => `${kind}/${place.name}` === task.component)).at(0)?.offset ?? null
    }
  }
}
