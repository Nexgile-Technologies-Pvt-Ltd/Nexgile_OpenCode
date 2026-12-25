/**
 * The API contracts worker of platform-api (DSI-1): reads, checks and compares contracts on a thread of its own, so a
 * crafted file can be stopped (`runner.ts`) instead of holding a request and the event loop. The rules are those the
 * web app runs in the browser (`@nexgile/spec-model/contracts`); ART-23's credential check, which the browser cannot
 * run, is added here. Nothing is fetched: a contract gets the texts it refers to with the request.
 *
 * Messages in: `{ id, task, … }`; out: `{ id, ok: true, result }` or `{ id, ok: false, error }` (the error's name
 * only: a message could quote the file).
 */
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { secretFindings, type SpecCheckFinding } from '@nexgile/spec-model/checks'
import { checkContract } from '@nexgile/spec-model/contracts/check'
import { compareContracts, type ContractComparison } from '@nexgile/spec-model/contracts/compare'
import { contractFindings } from '@nexgile/spec-model/contracts/findings'
import { contractPassages, type ContractPassage } from '@nexgile/spec-model/contracts/passages'
import { contractPlaces, type ContractPlaces } from '@nexgile/spec-model/contracts/places'
import { contractFilesIn } from '@nexgile/spec-model/contracts/refs'
import { strangeRequirements } from '@nexgile/spec-model/contracts/requirements'
import { readContract } from '@nexgile/spec-model/contracts/source'
import { apiSurface, type ApiSurface } from '@nexgile/spec-model/contracts/surface'
import { readContractDraft, type ContractDraft, type ContractInput } from './draft-reading.ts'

export type { ContractDraft, ContractInput } from './draft-reading.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

export type ContractTask =
  | { task: 'files'; path: string; text: string }
  /** Its problems; with the ids of the spec's requirements, also those its routes name and the spec does not have. */
  | { task: 'check'; name: string; contract: ContractInput; requirements?: readonly string[] }
  | { task: 'compare'; before: ContractInput; after: ContractInput }
  /** What to look for of the API in the code of others (IMP-4). */
  | { task: 'surface'; contract: ContractInput }
  /** Where its routes and components begin in the text, for an agent that reads it in pages. */
  | { task: 'places'; text: string }
  /** What the search in Specs finds of it (SPC-14). */
  | { task: 'passages'; path: string; name: string; text: string }
  /** A contract the agent proposes: its errors, its routes with their requirements, those of `requirements` written into it first. */
  | { task: 'draft'; contract: ContractInput; requirements?: Array<[route: string, requirements: string[]]> }

export type ContractTaskResult<T extends ContractTask> = T extends { task: 'files' }
  ? string[]
  : T extends { task: 'check' }
    ? { findings: SpecCheckFinding[]; omitted: number }
    : T extends { task: 'draft' }
      ? ContractDraft
      : T extends { task: 'surface' }
        ? ApiSurface | null
        : T extends { task: 'places' }
          ? ContractPlaces
          : T extends { task: 'passages' }
            ? ContractPassage[] | null
            : ContractComparison

export type ContractWorkerRequest = ContractTask & {
  id: number
  /** Tests only (`NODE_ENV=test`): make this run throw or never end. */
  fault?: 'throw' | 'hang'
}

function run(request: ContractTask): string[] | { findings: SpecCheckFinding[]; omitted: number } | ContractComparison | ContractDraft | ApiSurface | ContractPlaces | ContractPassage[] | null {
  switch (request.task) {
    case 'files':
      return contractFilesIn(request.path, readContract(request.text))
    case 'check': {
      const { path, text, others } = request.contract
      const texts = new Map(others)
      const { source, problems, omitted } = checkContract(path, text, texts)
      const strange = strangeRequirements(path, source, new Set(request.requirements), texts)
      const secrets = findSecretsInContent(text).filter((hit) => hit.line !== undefined).map((hit) => ({ line: hit.line!, rule: hit.rule, label: hit.label }))
      const findings = [...contractFindings(request.name, [...problems, ...strange]), ...secretFindings('contract', secrets, request.name)].sort((a, b) => a.line - b.line)
      return { findings, omitted }
    }
    case 'surface':
      return apiSurface(request.contract.path, request.contract.text, new Map(request.contract.others))
    case 'places':
      return contractPlaces(request.text)
    case 'passages':
      return contractPassages(request.path, request.name, request.text)
    case 'draft':
      return readContractDraft(request.contract, request.requirements)
    case 'compare': {
      const side = ({ path, text, others }: ContractInput) => ({ path, text, others: new Map(others) })
      return compareContracts(side(request.before), side(request.after))
    }
  }
}

self.onmessage = (event: MessageEvent) => {
  const request = event.data as ContractWorkerRequest
  try {
    if (request.fault && process.env.NODE_ENV === 'test') {
      if (request.fault === 'throw') throw new TypeError('contract fault')
      for (;;) {
        // a run that never ends: the runner stops it after its time
      }
    }
    self.postMessage({ id: request.id, ok: true, result: run(request) })
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}
