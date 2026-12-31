/**
 * DGN-5: the page of a design that nobody has written yet. It says what belongs there, section by section, and people who may write it
 * begin with **Write it myself** or **Let the agent draft it**; the agent only where the page of the feature says something to draft from.
 *
 * While somebody writes the first words it stays, over the page that is made meanwhile (`FirstWordsField.tsx`).
 */
import { useRef } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { PencilLine, Sparkles } from 'lucide-react'
import type { BegunFeatureDesign, DesignPlace, SpecProjectDetail } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import type { AgentProblem } from '../agent/model'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { DocumentName } from '../editor/DocumentName'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { featurePath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { FirstWordsField } from './FirstWordsField'
import { writeProblem } from './model'
import './design-place.css'

export interface DesignPlaceViewProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  owner: string
  featureId: string
  /** Null: the page is there already, and words that were typed before it wait to go into it. */
  place: DesignPlace | null
  /** Somebody writes the first words. */
  isWriting: boolean
  onWrite(): void
  isMade: boolean
  editor: Editor | null
  onBegun(answer: BegunFeatureDesign): void
  onDone(): void
  onUnsent(isUnsent: boolean): void
  onRefused(isRefused: boolean): void
  /** The agent works on it: the page is there. */
  onDrafting(): Promise<void>
}

export function DesignPlaceView({ client, orgId, orgSlug, project, owner, featureId, place, isWriting, onWrite, isMade, editor, onBegun, onDone, onUnsent, onRefused, onDrafting }: DesignPlaceViewProps) {
  const { t } = useTranslation()
  const usesAi = useFlag('cloud.ai', orgId)
  const { busy, problem, run } = useOneAction<AgentProblem>(writeProblem)
  const isPart = seesLess(project)
  const mayWrite = !isPart && projectAllows(project, 'spec.create')
  const mayDraft = !isPart && usesAi && place?.hasText === true && projectAllows(project, 'document.edit')
  const draft = () =>
    run(async () => {
      await client.call('specs.featureDesigns.write', { params: { orgId, projectId: project.id }, body: { featureIds: [featureId] } })
      await onDrafting()
    })
  const page = useRef<HTMLDivElement>(null)
  const leave = () => {
    flushSync(onDone)
    page.current?.querySelector<HTMLElement>('[data-design-place-write]')?.focus()
  }
  const [first, ...others] = place?.sections ?? []
  const field = isWriting && (
    <FirstWordsField
      client={client}
      orgId={orgId}
      projectId={project.id}
      featureId={featureId}
      owner={owner}
      label={first?.heading ?? t('specs.featureDesigns.link')}
      hint={first?.hint ?? ''}
      isMade={isMade}
      editor={editor}
      onBegun={onBegun}
      onDone={onDone}
      onUnsent={onUnsent}
      onRefused={onRefused}
      onLeave={leave}
    />
  )
  return (
    <div ref={page} className="design-place" data-design-place={isWriting ? 'writing' : 'empty'}>
      {place && (
        <>
          <DocumentName title={place.featureTitle} isInText={false} />
          <p className="design-place-of">
            {t('specs.featureDesigns.place.of')} <ShellLink href={featurePath(orgSlug, project.key, place.featureName)} data-design-place-feature="">{place.featureTitle}</ShellLink>
          </p>
          {!isWriting && (
            <div className="design-place-begin">
              <p>{t(mayWrite || mayDraft ? 'specs.featureDesigns.place.empty' : 'specs.featureDesigns.state.none')}</p>
              {(mayWrite || mayDraft) && (
                <div>
                  {mayWrite && <PrimaryButton onClick={onWrite} disabled={busy} data-design-place-write=""><PencilLine aria-hidden="true" className="size-4" />{t('specs.featureDesigns.writeMyself')}</PrimaryButton>}
                  {mayDraft && <SecondaryButton onClick={() => void draft()} disabled={busy} data-design-place-draft=""><Sparkles aria-hidden="true" className="size-4" />{t(busy ? 'specs.featureDesigns.dialog.starting' : 'specs.featureDesigns.place.draft')}</SecondaryButton>}
                </div>
              )}
              <SpecsProblemNotice problem={problem} />
            </div>
          )}
          {place.intro !== '' && <p className="design-place-hint">{place.intro}</p>}
          {first && <h2>{first.heading}</h2>}
        </>
      )}
      {field}
      {place && !isWriting && first && first.hint !== '' && <p className="design-place-hint">{first.hint}</p>}
      {others.map(({ heading, hint }, i) => (
        <section key={i} className="design-place-next">
          <h2>{heading}</h2>
          {hint !== '' && <p className="design-place-hint">{hint}</p>}
        </section>
      ))}
    </div>
  )
}
