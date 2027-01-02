/**
 * Questions about runs in the program (OBS-6): which model answers, by which rules of the area, and who goes on with a question when the program that had
 * it is gone. docs/agents/run-questions.md is the page.
 */
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import { createContentChecks, type ContentChecksOptions } from '@nexgile/agent-runtime/content-checks'
import type { Clock, ModelClient, Stops } from '@nexgile/agent-runtime/contracts'
import { RunQuestionDesk } from '@nexgile/agent-runtime/run-questions'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords } from './log.ts'
import { lookingPart, type Part } from './parts.ts'
import { looksFor, type LooksParts } from './run-questions/looks.ts'
import type { Settings } from './settings.ts'

export interface RunQuestionsBase extends LooksParts {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  models: Pick<ModelClient, 'call' | 'highestCost'>
  classes: Pick<ClassDesk, 'forPerson'>
  stops: Pick<Stops, 'covering'>
  labelsOf(areaId: string): Promise<readonly string[]>
  /** The rules of the area for a text that belongs to no case. */
  rules: Omit<ContentChecksOptions, 'values'>
  /** Which of several programs with one database this is. */
  programId: string
  clock: Clock
}

/** So the question of a program that was killed goes on soon after its time is over. */
const ROUND_MS = 5_000
/** A question is gone soon after midnight in the area. */
const CLEAN_MS = 10 * 60_000

export function createRunQuestions({ settings, areaSettings, store, releases, models, classes, stops, labelsOf, rules, programId, clock, log }: RunQuestionsBase, { roundMs = ROUND_MS, beatMs }: { roundMs?: number; beatMs?: number } = {}): { runQuestions: RunQuestionDesk; part: Part } {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'run_questions') && hasFeature(settings, area, 'runs')
  const runQuestions = new RunQuestionDesk({
    store, clock, models, classes, stops, labelsOf, keys: settings.encryptionKeys, program: programId,
    settingOf: (area) => (isOn(area) ? areaSettings.of(area, 'runQuestions') : null),
    checksWith: (values) => createContentChecks({ ...rules, values }),
    looksFor: (wanted) => looksFor({ store, releases, log }, wanted),
    ...(beatMs !== undefined && { beatMs }),
    onError: (error, { areaId, question }) => log.warn('run_question_failed', { area: areaId, question, ...errorWords(error) }),
  })
  const areas = settings.areas.map(({ id }) => id).filter(isOn)
  const where = whereWaits({ store, clock }, 'run_questions.where', ['runQuestions'])
  let cleanedAt = 0
  const look = async (): Promise<void> => {
    const isTimeToClean = performance.now() - cleanedAt > CLEAN_MS || cleanedAt === 0
    if (isTimeToClean) cleanedAt = performance.now()
    for (const area of isTimeToClean ? areas : await where.among(areas)) {
      try {
        await runQuestions.round(area)
        if (isTimeToClean) await runQuestions.clean(area)
      } catch (err) {
        log.warn('run_questions_wait', { area, ...errorWords(err) })
      }
    }
  }
  const looking = lookingPart('run_questions', look, roundMs)
  return {
    runQuestions,
    part: { ...looking, stop: async (deadline) => void (await Promise.all([runQuestions.close(), looking.stop(deadline)])) },
  }
}
