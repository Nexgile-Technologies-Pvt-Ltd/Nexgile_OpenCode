/** What a new conversation has to choose before its first message (TOL-2, #2151). docs/agents/connection-choices.md */
import { type ReactNode, useRef, useState } from 'react'
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { type Chosen, type FormChoices, missingIn, said, usualOf } from './chosen.ts'

/** Loaded for an agent that has something to choose: most have nothing. */
const CHOOSE = { path: 'choices/talk', load: async () => (await withLateTexts(import('./pages/ChooseForTalk.tsx'), 'choices', 'chosen', 'connect.kind', 'inbox.problem', 'starts.form')).ChooseForTalk }

export interface ChoiceOfTalk {
  /** Null: there is nothing to choose. */
  field: ReactNode
  /** False: something is not chosen yet, and the page says what. */
  isReady(): boolean
  /** What goes along with the first message. */
  body: { connections?: Record<string, string> }
}

export function useChoiceOfTalk(all: readonly FormChoices[] = []): ChoiceOfTalk {
  const [own, setOwn] = useState<Chosen>({})
  const [isAsked, setAsked] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const chosen = { ...usualOf(all), ...own }
  const missing = missingIn(all, chosen)
  if (all.length === 0) return { field: null, isReady: () => true, body: {} }
  return {
    field: (
      <div ref={box} className="space-y-4">
        <OpenPage page={CHOOSE} all={all} chosen={chosen} onChoose={setOwn} isMissing={new Set(isAsked ? missing.map(({ name }) => name) : [])} />
      </div>
    ),
    isReady: () => {
      if (missing.length === 0) return true
      setAsked(true)
      box.current?.querySelector<HTMLElement>(`[data-field="connections.${missing[0]!.name}"] input:not(:disabled)`)?.focus()
      return false
    },
    body: { connections: said(all, chosen) },
  }
}
