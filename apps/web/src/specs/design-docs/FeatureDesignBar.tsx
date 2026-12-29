/**
 * The Design level tab of a spec's design document (SPC-09 step 8): the level the document is written at (from its
 * headings), **Add low-level sections** (the missing headings of the low-level template, in its order, as one change
 * or one suggestion) and **Add to Affects** (a link to a system design document in the Affects section, one change or
 * one suggestion too). Whoever may neither write nor suggest reads the level and is not offered either. Changing the
 * spec's own design level stays SPC-01's spec setting.
 */
import { useEffect, useReducer, useState } from 'react'
import { CheckCircle2, Layers3, Link2, ListPlus } from 'lucide-react'
import type { Transaction } from '@tiptap/pm/state'
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { writeInDocument } from '../suggestions/written'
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
  /** Why nothing was written, as an i18n key. */
  const [failed, setFailed] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)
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
  const LevelIcon = missing.length === 0 ? CheckCircle2 : Layers3
  const mayWrite = ctx.allowed.includes('document.edit') || ctx.allowed.includes('document.suggest')
  const canChange = ctx.mode !== 'viewing' && editor.isEditable && !isSending

  // In Suggesting the new blocks are one whole-block suggestion
  async function apply(make: (opts: { suggestionId?: string }) => Transaction | null) {
    if (!editor || editor.isDestroyed || isSending) return
    const suggestionId = ctx.mode === 'suggesting' ? crypto.randomUUID() : undefined
    const tr = make({ suggestionId })
    if (!tr) return
    setIsSending(true)
    const not = await writeInDocument(editor, ctx, tr, suggestionId ? [suggestionId] : [], client)
    setIsSending(false)
    setFailed(not === 'readOnly' ? 'specs.quality.errors.readOnly' : not)
    if (not || editor.isDestroyed) return
    // both add at the end of a section or of the document, away from the caret: the person is taken there
    let added = editor.state.selection.from
    tr.mapping.maps[0]?.forEach((_from, _to, at) => {
      added = at + 1
    })
    revealRange(editor, { from: added, to: added })
  }
  const addSections = () => apply(opts => addLowLevelSections(editor.state, opts))
  const addAffects = () => openLinkPicker(ctx.documentId, 'affects', ({ href, text }) => apply(opts => addAffectsLink(editor.state, href, text, opts)))

  return (
    <div className="flex flex-col gap-3" data-feature-design-bar={level}>
      <p className="flex items-start gap-2 text-label-sm font-medium">
        <LevelIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
        {t(level === 'low-level' ? 'specs.designDocs.feature.lowLevel' : 'specs.designDocs.feature.highLevel')}
      </p>
      {missing.length > 0 && <p className="text-label-sm text-foreground/70" data-feature-design-missing={missing.length}>{t('specs.designDocs.feature.missing', { sections: missing.join(', ') })}</p>}
      {mayWrite && (
        <>
          <SecondaryButton
            className="min-h-9 w-full gap-2 wrap-anywhere"
            disabled={!canChange || missing.length === 0}
            onClick={() => void addSections()}
            data-add-low-level=""
          >
            <ListPlus aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.designDocs.feature.addLowLevel')}
          </SecondaryButton>
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <p className="text-label-sm text-secondary">{t('specs.designDocs.feature.affectsHint')}</p>
            <SecondaryButton className="min-h-9 w-full gap-2 wrap-anywhere" disabled={!canChange} onClick={addAffects} data-add-affects="">
              <Link2 aria-hidden="true" className="size-4 shrink-0" />
              {t('specs.designDocs.feature.addAffects')}
            </SecondaryButton>
          </div>
        </>
      )}
      {failed && <Notice>{t(failed)}</Notice>}
    </div>
  )
}
