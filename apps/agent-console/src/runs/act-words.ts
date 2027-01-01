/** What was done on the computer of an agent (SBX-4) or on its workbench (TOL-4), in a few words. */
import type { ComputerDoes, WorkbenchDoes } from '@nexgile/agent-runtime/contracts'
import { inWords } from '../i18n/in-words.ts'
import type { TextKey } from '../i18n/index.ts'
import type { Words } from './words.ts'

/** `Press something`: what stands in a sentence of the story, which never holds a value of the case. */
const SOME: Readonly<Record<ComputerDoes, TextKey>> = {
  look: 'runs.story.act.look', open: 'runs.story.act.open', press: 'runs.story.act.press', enter: 'runs.story.act.enter', fill: 'runs.story.act.fill', choose: 'runs.story.act.choose', attach: 'runs.story.act.attach', back: 'runs.story.act.back',
  tab: 'runs.story.act.tab', sign_in: 'runs.story.act.signIn', code: 'runs.story.act.code', point: 'runs.story.act.point', type: 'runs.story.act.type', key: 'runs.story.act.key', scroll: 'runs.story.act.scroll',
}

export const someAct = (act: ComputerDoes, words: Words): string => inWords(words.t, SOME, act)

/** `run a command`, for the same places. */
export const someWork = (act: WorkbenchDoes, words: Words): string => words.t(`runs.story.bench.${act}`)
