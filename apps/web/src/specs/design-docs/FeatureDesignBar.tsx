/**
 * The Design level tab of a spec's design document (SPC-09 step 8): the level the document is written at (from its
 * headings), **Add low-level sections** (the missing headings of the low-level template, in its order, as one change
 * or one suggestion) and **Add to Affects** (a link to a system design document in the Affects section, one change or
 * one suggestion too). Changing the spec's own design level stays SPC-01's spec setting.
 */
import { useEffect, useReducer } from 'react'
import type { Transaction } from '@tiptap/pm/state'
import { useTranslation } from 'react-i18next'
import { suggestionsIn } from '@nexgile/spec-editor'
import { SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { quoteOf } from '../suggestions/suggest-plugin'
import type { SpecDocumentContext } from '../editor/registries'
import { revealRange } from '../editor/reveal'
import { openLinkPicker } from './CodeLinkPicker'
import { addAffectsLink, addLowLevelSections, sectionNames } from './feature-design'
import { designLevelOf, missingLowLevelHeadings } from './links-model'

export function FeatureDesignBar({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const editor = ctx.editor
  // the headings change as people type: read them again on each change of the document
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!editor) return
    const onUpdate = () => redraw()
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
    }
  }, [editor])
  if (!editor || editor.isDestroyed) return null
  const names = sectionNames(editor.state.doc)
  const level = designLevelOf(names)
  const missing = missingLowLevelHeadings(names)
  const canChange = ctx.mode !== 'viewing' && editor.isEditable

  // In Suggesting the new blocks are one whole-block suggestion, registered as Suggesting registers what is typed
  async function apply(make: (opts: { suggestionId?: string }) => Transaction | null) {
    if (!editor || editor.isDestroyed) return
    const suggestionId = ctx.mode === 'suggesting' ? crypto.randomUUID() : undefined
    const tr = make({ suggestionId })
    if (!tr) return
    editor.view.dispatch(tr)
    // both add at the end of a section or of the document, away from the caret: the person is taken there
    let added = editor.state.selection.from
    tr.mapping.maps[0]?.forEach((_from, _to, at) => {
      added = at + 1
    })
    revealRange(editor, { from: added, to: added })
    if (!suggestionId) return
    const made = suggestionsIn(editor.state.doc, suggestionId).get(suggestionId)
    if (made) await client.call('specs.suggestions.register', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, body: { id: suggestionId, kind: 'insert', anchor: { quote: quoteOf(editor.state.doc, made) } } }).catch(() => undefined)
  }
  const addSections = () => apply(opts => addLowLevelSections(editor.state, opts))
  const addAffects = () => openLinkPicker(ctx.documentId, 'affects', ({ href, text }) => apply(opts => addAffectsLink(editor.state, href, text, opts)))

  return (
    <div className="flex flex-col gap-3" data-feature-design-bar={level}>
      <p className="text-label-sm">{t(level === 'low-level' ? 'specs.designDocs.feature.lowLevel' : 'specs.designDocs.feature.highLevel')}</p>
      {missing.length > 0 && <p className="text-label-sm text-foreground/70" data-feature-design-missing={missing.length}>{t('specs.designDocs.feature.missing', { sections: missing.join(', ') })}</p>}
      <SecondaryButton
        className="self-start"
        disabled={!canChange || missing.length === 0}
        onClick={() => void addSections()}
        data-add-low-level=""
      >
        {t('specs.designDocs.feature.addLowLevel')}
      </SecondaryButton>
      <SecondaryButton className="self-start" disabled={!canChange} onClick={addAffects} data-add-affects="">
        {t('specs.designDocs.feature.addAffects')}
      </SecondaryButton>
      <p className="text-label-sm text-foreground/70">{t('specs.designDocs.feature.affectsHint')}</p>
    </div>
  )
}
