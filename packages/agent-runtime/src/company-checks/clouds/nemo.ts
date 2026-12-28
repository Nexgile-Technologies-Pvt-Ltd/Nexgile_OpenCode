/**
 * NVIDIA NeMo Guardrails, a server in the company's own network or in a cloud. Read on 28 December 2026:
 *
 * - https://docs.nvidia.com/nemo/guardrails/reference/guardrails-api-server/checks/check-content.md (`/v1/checks` of the library)
 * - https://docs.nvidia.com/nemo-platform/latest/documentation/guardrail-models/core-concepts/running-checks.md (`…/checks` of the platform)
 *
 * Both take the same request. The first says `passed`, `modified` or `blocked`, the second `success` or `blocked`, with a list of its rails.
 */
import { nameOf, nothingFound, objectOf } from './finds.ts'
import { hiddenIn } from './hidden-in.ts'
import type { NemoGuardrails } from './servers.ts'
import { type CloudService, CloudUnclear } from './service.ts'

export function nemoGuardrails({ target: { url }, config, model }: Pick<NemoGuardrails, 'target' | 'config' | 'model'>): CloudService {
  return {
    // its rails ask a model, which reads the whole text
    longest: 10_000,
    async look(text, place, ask) {
      const role = place === 'to_system' ? 'assistant' : 'user'
      const { status, rail, content, rails_status: rails } = objectOf(await ask({ url, body: { model, messages: [{ role, content: text }], guardrails: { config_id: config } } }))
      const finds = nothingFound()
      if (status === 'passed' || status === 'success') return finds
      if (status === 'blocked') {
        const names = Object.entries(objectOf(rails)).filter(([, one]) => objectOf(one).status === 'blocked').map(([name]) => name)
        finds.blocked.push(...(names.length > 0 ? names : [rail]).map((name) => (name ? `the rail "${nameOf(name)}"` : 'one of its rails')))
      } else if (status === 'modified' && typeof content === 'string') {
        finds.values.push(...hiddenIn(text, content).map((at) => ({ ...at, kind: null, as: 'a value that a rail hides' })))
      } else if (typeof status === 'string' && status !== 'modified') {
        finds.others.push(`the status "${nameOf(status)}"`)
      } else throw new CloudUnclear('The answer has no "status".')
      return finds
    },
  }
}
