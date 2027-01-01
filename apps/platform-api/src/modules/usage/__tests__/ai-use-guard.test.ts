/**
 * Nobody may use a model past the budgets in money (CTL-1): this lists every place of platform-api that asks a model, counts its use, or writes what was
 * spent. A new one fails here until it goes through `ai-use.ts` and the budgets, or somebody writes down why it costs the organisation nothing. What a
 * runner is asked for is in `../runner-spending.ts`, which does not compile without a word for each new channel.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { PLATFORM_SERVICES } from '@nexgile/platform-client/internal'
import { SPENDING, workOfCall } from '../runner-spending.ts'

const SRC = resolve(import.meta.dir, '../../..')
const SOURCES = [...new Bun.Glob('**/*.ts').scanSync({ cwd: SRC })]
  .filter((path) => !path.includes('__tests__') && !path.endsWith('.test.ts'))
  .map((path) => ({ path: relative(SRC, join(SRC, path)).replaceAll('\\', '/'), text: readFileSync(join(SRC, path), 'utf8') }))

const having = (what: RegExp): string[] => SOURCES.filter(({ text }) => what.test(text)).map(({ path }) => path).sort()
const textOf = (path: string): string => SOURCES.find((s) => s.path === path)!.text

/** Files that may speak with a maker of models, and why that is counted, or costs the organisation nothing. */
const ASKS_A_MODEL: Record<string, string> = {
  'modules/ai-settings/cowork-models.ts': 'the functions that ask: `askModel` and `askOnce`, whose callers are below',
  'studio/hosted/models.ts': 'the models of a trial, which Nexgile pays, with a limit of their own before each call (HST-1)',
}

/** Who calls `askModel`, or `askOnce`, which it is made of: each of them asks the budgets first and counts what was used. */
const CALLS_ASK_MODEL = ['modules/ai-settings/cowork.ts', 'modules/ai-settings/key-check.ts', 'wiki/model.ts']
const CALLS_ASK_ONCE = ['company-map/ask/answer.ts', 'company-map/one-question.ts', 'cowork/code-questions/answer.ts', 'cowork/talk/turn.ts']

describe('every use of a model is counted, and asks the budgets', () => {
  test('the scan reads the whole program', () => {
    expect(SOURCES.length).toBeGreaterThan(500)
    expect(textOf('modules/usage/ai-use.ts')).toContain('createAiUseRecorder')
  })

  test('only the listed files speak with a maker of models', () => {
    // the packages of the makers, and the paths of their interfaces
    const maker = /@earendil-works\/pi-ai\/api|from '@(?:anthropic-ai|openai|google\/genai|aws-sdk\/client-bedrock)|from 'openai'|\/v1\/messages|\/chat\/completions|\/v1\/responses|\/audio\/transcriptions|\/v1\/embeddings|:generateContent|:streamGenerateContent/
    expect(having(maker)).toEqual(Object.keys(ASKS_A_MODEL).sort())
  })

  test('whoever asks one asks the budgets first and records the use the one way', () => {
    expect(having(/\baskModel\(/).filter((path) => path !== 'modules/ai-settings/cowork-models.ts')).toEqual(CALLS_ASK_MODEL)
    expect(having(/\baskOnce\b[^\n]* from '[^']*cowork-models\.ts'/)).toEqual(CALLS_ASK_ONCE)
    for (const path of [...CALLS_ASK_MODEL, ...CALLS_ASK_ONCE]) {
      // answers about code are held and counted by the two functions that cowork.ts hands over
      expect([path, /requireRoom|holdMoney|\bq\.hold\(/.test(textOf(path)), /aiUse\.record|recordTokens|\bq\.counted\(/.test(textOf(path))]).toEqual([path, true, true])
    }
  })

  test('the meters of the models are written in one place, and so is what was spent', () => {
    // a meter with its quantity: `['ai.tokens.input', …]`, or `meter: 'ai.…'` beside a `quantity`
    expect(having(/\['ai\.(?:tokens\.[a-z_]+|cost_estimate_microusd)', (?!')|meter: 'ai\.[^}]*\bquantity\b/)).toEqual(['modules/usage/ai-use.ts'])
    expect(having(/insert into usage_events/)).toEqual(['modules/usage/record.ts'])
    expect(having(/insert into spend_(?:entries|buckets)/)).toEqual(['modules/usage/spend.ts'])
    expect(having(/\brecordSpend\(/)).toEqual(['modules/usage/ai-use.ts', 'modules/usage/spend.ts'])
  })

  test('what begins work in a runner is named, channel by channel; the rest costs nothing', () => {
    const begins = Object.entries(PLATFORM_SERVICES).flatMap(([service, { channels }]) => channels.map((channel) => [`${service} ${channel}`, workOfCall(service, channel)] as const)).filter(([, work]) => work !== null)
    expect(Object.fromEntries(begins)).toEqual({
      'all-work allWork:answer': 'thread',
      'all-work allWork:tell': 'thread',
      'cowork-chat threads:answerOutsideAsk': 'thread',
      'cowork-workstreams threads:outsideWorkstream': 'thread',
      'cowork-doors threads:startOutsideThread': 'thread',
      'cowork-doors threads:sendToOutsideThread': 'thread',
      'previews previews:comment': 'thread',
      'push threads:answerWait': 'thread',
      'task-starts automations:startTasks': 'automation',
      'specs-agent specs:runAgentJob': 'specs',
      'specs-agent specs:agentChatSend': 'specs',
      'specs-agent specs:runTestExecution': 'specs',
      'handoff threads:startWorkItemThread': 'cloud_run',
      'handoff threads:sendToThread': 'cloud_run',
    })
    expect(Object.keys(SPENDING).sort()).toEqual(Object.keys(PLATFORM_SERVICES).sort())
    for (const unknown of ['constructor', '__proto__', 'nothing']) expect([workOfCall(unknown, 'x'), workOfCall('handoff', unknown)]).toEqual([null, null])
  })
})
