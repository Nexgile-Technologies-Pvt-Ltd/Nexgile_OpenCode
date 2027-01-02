/** The pages for employees, in the order of their navigation. The code of each is loaded when somebody opens it. */
import type { ComponentType } from 'react'
import type { Answer } from '../api/client.ts'
import { type TextKey, withLateTexts } from '../i18n/index.ts'
import type { AreaOfMe, Feature } from '../pages/index.ts'

/** How the pages of an area look, and what they say about themselves. Null: that is not known yet. */
/** Null: the area has none, or nobody knows it. Undefined: that is asked. */
export type Look = Answer<'work.get'> | null | undefined

export interface WorkPageProps {
  area: AreaOfMe
  /** The person who is signed in. */
  me: { id: string; name: string }
  look: Look
  /** The parts of the address after the page. */
  rest: readonly string[]
}

export interface WorkPage {
  path: string
  title: TextKey
  /** Only in an area where this part is on. */
  feature?: Feature
  load(): Promise<ComponentType<WorkPageProps>>
}

export const WORK_PAGES: readonly WorkPage[] = [
  { path: 'chat', title: 'work.chat', load: async () => (await withLateTexts(import('./pages/Chat.tsx'), 'chat', 'chat.delete', 'chat.rename', 'files', 'files.password', 'inbox.field', 'runs.budget', 'runs.reads', 'runs.sentences.source', 'sending', 'sentences', 'work', 'wrong')).Chat },
  { path: 'forms', title: 'work.forms', load: async () => (await withLateTexts(import('./pages/Forms.tsx'), 'files', 'files.password', 'inbox.field', 'runs.budget', 'sending', 'starts', 'starts.form', 'starts.refused', 'unsure', 'work')).Forms },
  { path: 'cases', title: 'work.cases', load: async () => (await withLateTexts(import('./pages/Cases.tsx'), 'content.kind', 'elsewhere', 'files', 'inbox.list', 'inside', 'otherwise.how', 'outside.why', 'runs.asker', 'runs.budget', 'runs.code', 'runs.content', 'runs.fact', 'runs.fit', 'runs.head', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.list', 'runs.memory', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'runs.waits', 'severity', 'work')).Cases },
  { path: 'about-me', title: 'work.mine', feature: 'memory', load: async () => (await withLateTexts(import('./pages/AboutMe.tsx'), 'agents.list', 'files', 'inbox.files', 'inbox.values', 'memories', 'memories.owners', 'memory', 'unsure', 'work')).AboutMe },
]
