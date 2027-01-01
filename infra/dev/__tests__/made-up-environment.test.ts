/**
 * The fake model as the one that describes what a repository needs (infra/dev/made-up-environment.ts), over HTTP as platform-api asks it, with the
 * platform's own questions: what it answers for the made-up projects is what the platform takes.
 */
import { afterAll, expect, test } from 'bun:test'
import { filesToShow, pathsOnAPage } from '../../../apps/platform-api/src/environments/propose/choose.ts'
import { firstQuestion, nextQuestion, readAnswer, type Question, type WhatIsKnown } from '../../../apps/platform-api/src/environments/propose/question.ts'
import { startStackFakeLlm } from '../fake-llm.ts'
import { FAKE_LLM_REPLY } from '../fake-llm-config.ts'
import { ENVIRONMENT_FAKE_MODEL } from '../made-up-environment.ts'
import { MADE_UP_PROJECTS, type MadeUpProject } from '../made-up-projects.ts'

const server = await startStackFakeLlm({ port: 0 })
afterAll(() => server.close())

const ask = async ({ instructions, message }: Question, model = ENVIRONMENT_FAKE_MODEL): Promise<string> => {
  const body = { model, stream: true, messages: [{ role: 'system', content: instructions }, { role: 'user', content: message }] }
  const response = await fetch(`${server.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return [...(await response.text()).matchAll(/^data: (\{.*\})$/gm)].map(([, json]) => (JSON.parse(json!) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content ?? '').join('')
}
const knownOf = ({ name, folder, files }: Pick<MadeUpProject, 'name' | 'folder' | 'files'>): WhatIsKnown => {
  const paths = Object.keys(files)
  return {
    repository: `acme/${name}`, folder, files: filesToShow(paths, folder).map((path) => ({ path, text: files[path]! })), paths: pathsOnAPage(paths, folder), hosts: ['registry.npmjs.org'], hasPackages: false, secrets: [],
    machine: '4 processors and 8 GB of memory',
  }
}
const project = (name: string) => MADE_UP_PROJECTS.find((one) => one.name === name)!
const taken = async (known: WhatIsKnown, question: Question) => {
  const answer = readAnswer(await ask(question), known, {}, () => false)
  return answer.ok ? answer : (expect(answer).toEqual({ ok: true } as never), null as never)
}

test('each made-up project gets a description that the platform takes, with a check', async () => {
  const found: Record<string, string> = {}
  for (const one of MADE_UP_PROJECTS) {
    const known = knownOf(one)
    const { proposed, isNothing } = await taken(known, firstQuestion(known))
    expect(isNothing).toBe(false)
    found[one.name] = /^check: "?(.*?)"?$/m.exec(proposed.text)?.[1] ?? 'none'
  }
  expect(found).toEqual({
    'shop-web': 'npm run test', 'shop-api': 'pnpm run test', 'price-list': '.venv/bin/python -m unittest', 'old-reports': '.venv/bin/python -m unittest', 'stock-counter': 'go test ./...', 'label-printer': 'cargo test',
    office: 'npm run test', thermostat: 'make test',
  })
})

test('what the log of a failed try asks for stands in the next one, and it says why', async () => {
  const known = knownOf(project('shop-api'))
  const first = await taken(known, firstQuestion(known))
  expect(first.proposed.text).not.toContain('generate')
  const again = await taken(known, nextQuestion(known, [{ text: first.proposed.text, message: 'The check ended with exit code 1.', log: `Error: src/prices.json is not there. Run "pnpm run generate" first.\n    at src/prices.js:5` }]))
  expect(again.proposed.text).toContain('- "pnpm install --frozen-lockfile"\n  - "pnpm run generate"')
  expect(again.proposed.reasons[0]).toContain('pnpm run generate')
})

test('a repository with only texts needs nothing, and other questions get the usual answer', async () => {
  const known = knownOf({ name: 'handbook', folder: '', files: { 'README.md': '# Handbook\n' } })
  expect((await taken(known, firstQuestion(known))).isNothing).toBe(true)
  expect(await ask({ instructions: 'You are a helpful assistant.', message: 'Hello' }, 'fake-model')).toBe(FAKE_LLM_REPLY)
})
