/**
 * Suggestions while somebody types in the code editor (SHW-7, docs/cloud/code-completion.md). server-core has the work; here is what a workspace adds: the
 * switch, the repositories, whose use it is (the name of the agent says it, `spending/`), the values of the workspace's secrets, which never go to a model, and the
 * organisation's rules for messages (`message-rules/while-typing.ts`).
 */
import { join } from 'node:path'
import type { LspManager } from '@nexgile/server-core/lsp/lsp-manager'
import { createCodeCompletion, createCompletionModels, createDayUse, createHiddenFiles, repositoryOf, type CodeCompletion } from '@nexgile/server-core/services/code-completion'
import { getCodeCompletion } from '@nexgile/shared/config'
import { CODE_COMPLETION_FEATURE, isFeatureDisabled } from './disabled-features.ts'
import { logEvent } from './log.ts'
import type { MessageRulesWhileTyping } from './message-rules/while-typing.ts'
import { MIN_REDACTED_SECRET_LENGTH } from './telemetry/redact.ts'

export const CODE_COMPLETION_DAY_FILE = 'code-completion-day.json'

export function createRunnerCodeCompletion(options: {
  configDir: string
  workspaceRoot: string
  lsp: Pick<LspManager, 'names'>
  secrets: () => Readonly<Record<string, string>>
  /** Null: there are none for messages. */
  rules: () => Pick<MessageRulesWhileTyping, 'holds' | 'suggested'> | null
}): CodeCompletion {
  const { configDir, workspaceRoot, lsp } = options
  const hidden = createHiddenFiles()
  return createCodeCompletion({
    models: createCompletionModels(),
    hidden: { isHidden: async (root, path, person) => (await hidden.isHidden(root, path, person)) || ((await options.rules()?.holds(path, person)) ?? false) },
    settle: async (text, around) => (await options.rules()?.suggested(text, around)) ?? text,
    day: createDayUse(join(configDir, CODE_COMPLETION_DAY_FILE)),
    settings: getCodeCompletion,
    isAllowed: () => !isFeatureDisabled(CODE_COMPLETION_FEATURE),
    // Somebody who may switch it off pays for it with a limit for a day, so it need not be found first
    isOnByDefault: true,
    rootOf: path => repositoryOf(path, workspaceRoot),
    names: (root, path, place, limits) => lsp.names(root, path, place, limits),
    clean: text => Object.values(options.secrets()).reduce((left, value) => (value.length >= MIN_REDACTED_SECRET_LENGTH ? left.replaceAll(value, '***') : left), text),
    log: fields => logEvent('code_completion', fields),
  })
}
