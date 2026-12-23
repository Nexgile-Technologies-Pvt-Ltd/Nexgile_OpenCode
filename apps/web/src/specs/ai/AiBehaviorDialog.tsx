/**
 * **AI behaviour** (DSI-7, docs/specs/ai-features.md): what the open requirements document says about the feature that uses AI, and
 * what is still open: the parts of the section, the targets with their test sets, and the topics of law to look at. From here
 * somebody adds the section, sets targets, or lets the agent draft it.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { serializeSpecDoc, suggestionsIn } from '@nexgile/spec-editor'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { shortName } from '../../shell/display'
import { platform } from '../../shell/platform'
import { languageOfDocument } from '../checks/requirement-insert'
import { ShellLink } from '../components/parts'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { aiTestSetPath, aiTestSetsPath } from '../paths'
import { quoteOf } from '../suggestions/suggest-plugin'
import { useProjectTestSets } from '../tests/ai/test-sets'
import { insertAiBehavior, isAiBehaviorWaiting } from './insert'
import { LEGAL_KEYS, LEGAL_TOPICS } from './legal-topics'
import { aiBehaviorState, type AiBehaviorState } from './model'

const LINK = 'rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const HEADING = 'text-label-sm font-semibold'

export interface AiBehaviorViewProps {
  state: AiBehaviorState
  language: SpecLanguage
  /** Where the project's test sets are; null: no links. */
  at: { orgSlug: string; projectKey: string } | null
  onSetTargets?: (() => void) | undefined
}

/** The dialog's body, without its editor (unit tests render it with `react-dom/server`). */
export function AiBehaviorView({ state, language, at, onSetTargets }: AiBehaviorViewProps) {
  const { t } = useTranslation()
  return (
    <>
      <section className="flex min-w-0 flex-col gap-2" data-ai-section={state.hasSection}>
        <h3 className={HEADING}>{t('specs.ai.section')}</h3>
        <p className="text-label-sm" data-ai-open={state.open}>
          {!state.hasSection ? t('specs.ai.noSection') : state.open === 0 ? t('specs.ai.complete') : t('specs.ai.openParts', { count: state.open })}
        </p>
        <ul className="grid min-w-0 gap-x-4 gap-y-1 text-label-sm sm:grid-cols-2">
          {state.parts.map(({ part, name, text }) => (
            <li key={part} className="flex min-w-0 gap-2" data-ai-part={part} data-said={text !== null}>
              <span aria-hidden="true">{text ? '✓' : '○'}</span>
              <span className="min-w-0 wrap-anywhere">
                <span lang={language} className={text ? 'font-medium' : ''}>{name}</span>
                {text ? <span className="block text-foreground/70" lang={language} dir="auto">{shortName(text, 120)}</span> : state.hasSection && <span className="text-foreground/70"> ({t('specs.ai.open')})</span>}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex min-w-0 flex-col gap-2">
        <h3 className={HEADING}>{t('specs.ai.targets')}</h3>
        {state.targets.length === 0 ? (
          <p className="text-label-sm" data-ai-no-target="">{t('specs.ai.noTargets')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border text-label-sm" data-ai-target-count={state.targets.length}>
            {state.targets.map((target) => (
              <li key={`${target.criterionId}:${target.line}`} className="flex min-w-0 flex-col gap-0.5 px-3 py-2" data-ai-target={target.criterionId} data-set={target.set?.is ?? 'none'}>
                <p className="min-w-0 wrap-anywhere"><span className="font-mono text-accent">{target.criterionId}</span> <span lang={language}>{target.text}</span></p>
                <p className="min-w-0 text-foreground/70 wrap-anywhere">
                  {target.set === null ? t('specs.ai.noTestSet') : target.set.is === 'missing' ? t('specs.ai.testSetMissing', { name: target.set.name }) : t('specs.ai.testSet', { name: target.set.name })}
                  {at && target.set?.is === 'there' && <> <ShellLink href={aiTestSetPath(at.orgSlug, at.projectKey, target.set.id)} className={LINK} aria-label={t('specs.ai.openTestSet', { name: target.set.name })} data-ai-open-set="">{t('specs.ai.openIt')}</ShellLink></>}
                  {at && target.set?.is === 'missing' && <> <ShellLink href={`${aiTestSetsPath(at.orgSlug, at.projectKey)}?new=${encodeURIComponent(target.set.name)}`} className={LINK} data-ai-import-set="">{t('specs.ai.importIt')}</ShellLink></>}
                </p>
              </li>
            ))}
          </ul>
        )}
        {(onSetTargets || at) && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
            {onSetTargets && <SecondaryButton onClick={onSetTargets} data-ai-set-targets="">{t('specs.ai.setTargets')}</SecondaryButton>}
            {at && <ShellLink href={aiTestSetsPath(at.orgSlug, at.projectKey)} className={LINK} data-ai-sets-link="">{t('specs.ai.toTestSets')}</ShellLink>}
          </div>
        )}
      </section>
      <section className="flex min-w-0 flex-col gap-2">
        <h3 className={HEADING}>{t('specs.ai.legal.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.ai.legal.intro')}</p>
        <ul className="flex min-w-0 flex-col gap-1 text-label-sm">
          {LEGAL_TOPICS.map(({ id, url }) => (
            <li key={id} className="min-w-0 wrap-anywhere" data-ai-legal={id}>
              {t(LEGAL_KEYS[id][0])}: <a href={url} target="_blank" rel="noreferrer noopener" className={LINK}>{t(LEGAL_KEYS[id][1])}</a>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

export interface AiBehaviorDialogProps extends Pick<AiBehaviorViewProps, 'at' | 'onSetTargets'> {
  ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'mode' | 'editor'>
  /** **Let the agent draft it**, where the agent and its skill are there. */
  onAskAgent?: (() => void) | undefined
  onClose(): void
  /** The section is in the document. */
  onDone(): void
  client?: SpecsClient
}

export default function AiBehaviorDialog({ ctx, at, onSetTargets, onAskAgent, onClose, onDone, client = platform }: AiBehaviorDialogProps) {
  const { t } = useTranslation()
  const { editor, orgId, projectId, documentId } = ctx
  const isSuggesting = ctx.mode === 'suggesting'
  const [isRefused, setIsRefused] = useState(false)
  const sets = useProjectTestSets(orgId, at ? projectId : null, client)
  // the document as it is while the dialog is open: others may write in it
  const doc = editor && !editor.isDestroyed ? editor.state.doc : null
  const language = useMemo(() => (doc ? languageOfDocument(doc) : 'en'), [doc])
  const state = useMemo(() => aiBehaviorState(doc ? serializeSpecDoc(doc) : '', language, sets), [doc, language, sets])
  const isWaiting = doc !== null && isAiBehaviorWaiting(doc)

  function add() {
    if (!editor || editor.isDestroyed || !editor.isEditable) return setIsRefused(true)
    const before = editor.state.doc
    const id = isSuggesting ? crypto.randomUUID() : undefined
    editor.view.dispatch(insertAiBehavior(editor.state, language, id))
    // an editor that may not write (its access changed meanwhile) drops the change without a word
    if (editor.state.doc.eq(before)) return setIsRefused(true)
    const suggestion = id && suggestionsIn(editor.state.doc).get(id)
    // the marks are in the document: the row is found again if this fails
    if (suggestion) void client.call('specs.suggestions.register', { params: { orgId, documentId }, body: { id: id!, kind: 'insert', anchor: { quote: quoteOf(editor.state.doc, suggestion) } } }).catch(() => undefined)
    onDone()
  }

  return (
    <SettingsDialog
      name="ai-behavior"
      wide="lg"
      scrollBody
      title={t('specs.ai.title')}
      description={<p>{t('specs.ai.intro')}</p>}
      onClose={onClose}
      onSubmit={() => (state.hasSection || isWaiting ? undefined : add())}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('specs.ai.close')}</SecondaryButton>
          {onAskAgent && !isWaiting && <SecondaryButton onClick={onAskAgent} data-ai-ask-agent="">{t('specs.ai.askAgent')}</SecondaryButton>}
          {!state.hasSection && !isWaiting && <PrimaryButton type="submit" data-ai-add-section="">{t(isSuggesting ? 'specs.ai.suggestSection' : 'specs.ai.addSection')}</PrimaryButton>}
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-5" data-ai-language={language}>
        {isRefused && <Notice>{t('specs.quality.errors.readOnly')}</Notice>}
        {isWaiting && <Notice tone="info">{t('specs.ai.waiting')}</Notice>}
        <AiBehaviorView state={state} language={language} at={at} onSetTargets={onSetTargets} />
      </div>
    </SettingsDialog>
  )
}
