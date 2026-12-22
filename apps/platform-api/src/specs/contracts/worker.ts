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
import { contractFilesIn } from '@nexgile/spec-model/contracts/refs'
import { readContract } from '@nexgile/spec-model/contracts/source'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

/** A contract with the other contracts it reaches, each by its path. */
export interface ContractInput {
  path: string
  text: string
  others: Array<[path: string, text: string]>
}

export type ContractTask =
  | { task: 'files'; path: string; text: string }
  | { task: 'check'; name: string; contract: ContractInput }
  | { task: 'compare'; before: ContractInput; after: ContractInput }

export type ContractTaskResult<T extends ContractTask> = T extends { task: 'files' } ? string[] : T extends { task: 'check' } ? { findings: SpecCheckFinding[]; omitted: number } : ContractComparison

export type ContractWorkerRequest = ContractTask & {
  id: number
  /** Tests only (`NODE_ENV=test`): make this run throw or never end. */
  fault?: 'throw' | 'hang'
}

function run(request: ContractTask): string[] | { findings: SpecCheckFinding[]; omitted: number } | ContractComparison {
  switch (request.task) {
    case 'files':
      return contractFilesIn(request.path, readContract(request.text))
    case 'check': {
      const { path, text, others } = request.contract
      const { problems, omitted } = checkContract(path, text, new Map(others))
      const secrets = findSecretsInContent(text).filter((hit) => hit.line !== undefined).map((hit) => ({ line: hit.line!, rule: hit.rule, label: hit.label }))
      const findings = [...contractFindings(request.name, problems), ...secretFindings('contract', secrets, request.name)].sort((a, b) => a.line - b.line)
      return { findings, omitted }
    }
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
