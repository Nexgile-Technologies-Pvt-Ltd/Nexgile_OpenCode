/**
 * WLK-1: before a plan begins it says when what was added is in another language than the one in which the agent will write, with one press to change
 * that. A brief in German gave a whole product in English: the language stands in the settings of the project, which nobody opens first.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecWorkflowView } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatLanguageName } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { rememberStandard } from '../../checks/id-style'
import { useWhoCan } from '../../components/only-read'
import { SpecsProblemNotice } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { projectAllows } from '../../permissions'
import { specsProblem, type SpecsProblem } from '../../specs-errors'

type Language = NonNullable<SpecWorkflowView['language']>['sources']

export interface WritesInProps {
  client: SpecsClient
  orgId: string
  project: Parameters<typeof projectAllows>[0] & { id: string }
  /** What the server says before the plan begins; undefined: both are the same, or nobody can tell. */
  language: SpecWorkflowView['language']
  /** Reads the view again. */
  onChanged(): Promise<unknown>
}

export function WritesIn({ client, orgId, project, language, onChanged }: WritesInProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  /** What this person chose here: the server has nothing to say of it any more. */
  const [chosen, setChosen] = useState<Language | null>(null)

  const said = useRef<HTMLParagraphElement>(null)
  const isDone = chosen !== null && !language
  // the button goes with the question: whoever pressed it with a key goes on from the answer, not from the top of the page
  useEffect(() => {
    if (isDone && isFocusLost()) said.current?.focus({ preventScroll: true })
  }, [isDone])

  async function writeIn(one: Language) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const params = { orgId, projectId: project.id }
      const expected = await client.call('specs.writingStandard.get', { params })
      rememberStandard(project.id, await client.call('specs.writingStandard.put', { params, body: { ...expected, language: one, expected } }))
      setChosen(one)
      await onChanged()
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm empty:hidden" data-writes-in={language?.documents ?? chosen ?? ''}>
      {/* there before anything is said in it, so that a screen reader hears what the press did */}
      <p ref={said} role="status" data-press-result="" tabIndex={-1} className="wrap-anywhere outline-none empty:hidden" data-writes-in-chosen="">{isDone ? t('specs.agent.getStarted.language.chosen', { language: formatLanguageName(chosen) }) : null}</p>
      {language && (
        <>
          <p className="wrap-anywhere">
            {t('specs.agent.getStarted.language.differs', { sources: formatLanguageName(language.sources), documents: formatLanguageName(language.documents) })}
            {!projectAllows(project, 'project.manage') && <> {who('specs.agent.getStarted.language.whoMay')}</>}
          </p>
          {projectAllows(project, 'project.manage') && (
            <SecondaryButton disabled={busy} aria-busy={busy || undefined} onClick={() => void writeIn(language.sources)} data-writes-in-change="">
              {t('specs.agent.getStarted.language.change', { language: formatLanguageName(language.sources) })}
            </SecondaryButton>
          )}
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}
