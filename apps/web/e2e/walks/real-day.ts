/** What the days with a real model share: how the model is given to the organisation, what it did with its tools, and what its pull requests change. */
import { messageText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { pricesOf } from '../specs/support/run-numbers.ts'
import type { FakeGithubHelpers, RealModel, TestOrg } from '../support/fixtures.ts'
import { shareModels } from '../support/workspace.ts'
import type { Files } from './commit.ts'

/** The model for the whole organisation, with its prices, so that each page says what it cost. */
export function sharesRealModel(org: TestOrg, realModel: RealModel): Promise<void> {
  const { input: inputPrice, cached: cachedInputPrice, output: outputPrice } = pricesOf(realModel.provider)!
  return shareModels(org, realModel, { [realModel.model]: { inputPrice, cachedInputPrice, outputPrice, contextWindow: realModel.contextWindow } }, realModel.model)
}

/** Every tool that a model called, in the words of its call, and the beginning of what came back. */
export function toolsIn({ proxy }: RealModel): string {
  const [calls, answers] = [new Map<string, string>(), new Map<string, string>()]
  for (const { body } of proxy.requests) {
    for (const message of (body?.messages ?? []) as Array<{ role: string; tool_call_id?: string; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> }>) {
      for (const call of message.tool_calls ?? []) calls.set(call.id, `${call.function.name} ${call.function.arguments}`)
      if (message.role === 'tool' && message.tool_call_id) answers.set(message.tool_call_id, messageText(message))
    }
  }
  return [...calls].map(([id, call]) => `>>> ${call.slice(0, 1_500)}\n${(answers.get(id) ?? '(nothing)').slice(0, 1_500)}\n`).join('\n')
}

export interface Request { number: number; title: string; changed: string[]; files: Files }
/** Every pull request of a repository, with all its files, and the paths of those that are not as `before`. */
export const requestsOf = async (fakeGithub: FakeGithubHelpers, fullName: string, before: Files): Promise<Request[]> =>
  Promise.all((await fakeGithub.pullRequests(fullName)).map(async ({ number, title, head }) => {
    const files = await fakeGithub.readFiles(fullName, head.sha)
    return { number, title, files, changed: Object.keys({ ...before, ...files }).filter(path => files[path] !== before[path]) }
  }))
