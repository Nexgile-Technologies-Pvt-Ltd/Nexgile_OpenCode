/**
 * Insert EARS criterion (SPC-08 step 6): a dialog that lists the EARS patterns with each one's description and example,
 * takes the parts of the chosen pattern (each may stay empty), shows the criterion it will write and inserts it at the
 * end of the Acceptance Criteria of the requirement the cursor is in, numbered with the next free number
 * (`ears-insert.ts`; GRN-9: under a stable requirement the dialog names the new criterion's ID, `AC-CHK-003.4`). Parts
 * left empty stay `<placeholder>`; the Checks tab lists each as `SPEC_PLACEHOLDER`. LNG-3: the patterns, their examples
 * and the criterion are in the document's language.
 *
 * It opens from the document toolbar, from the menu beside selected text, and by typing `/` in an empty line inside a
 * requirement's acceptance criteria (the editor has no slash menu of its own: this is the one entry of one). Outside a
 * requirement with Acceptance Criteria the dialog says where to put the cursor instead. A native `<dialog>` opened
 * with `showModal()`: focus stays inside, Escape closes it, and closing puts the focus back in the editor.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { earsPatterns, type EarsPatternId } from '@nexgile/spec-model/ears'
import { EARS_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { DIALOG_SCROLL_LAYOUT, DIALOG_SURFACE, DialogSections, showDialog } from '../../settings/components/DialogSections'
import { flagsStore, type FlagsStore } from '../../shell/flags'
import type { SpecDocumentContext } from '../editor/registries'
import { revealRange } from '../editor/reveal'
import { useWordHelp } from '../help/useWordHelp'
import { isSuggesting } from '../suggestions/suggest-remote'
import { isStableRequirementId } from '@nexgile/spec-model/requirement-ids'
import { criteriaPlaceAt, criterionItemText, earsCriterionText, insertEarsCriterion, type CriteriaPlace, type EarsFields } from './ears-insert'
import { languageOfDocument } from './requirement-insert'

const PART_FIELDS: ReadonlyArray<keyof EarsFields> = ['state', 'trigger', 'condition', 'feature', 'system', 'response']

/** The parts a pattern's template asks for, in the order the template of `language` has them. */
export function partsOf(pattern: EarsPatternId, language: SpecLanguage = 'en'): Array<keyof EarsFields> {
  const { parts, patterns } = EARS_LANGUAGES[language]
  const at = (field: keyof EarsFields) => patterns[pattern].template.indexOf(parts[field])
  return PART_FIELDS.filter((field) => at(field) !== -1).sort((a, b) => at(a) - at(b))
}

/** Which editor's dialog is open, and for which place (null: the cursor is not in acceptance criteria). */
interface OpenMenu {
  documentId: string
  place: CriteriaPlace | null
  language: SpecLanguage
}

let open: OpenMenu | null = null
const listeners = new Set<() => void>()

function setOpen(next: OpenMenu | null) {
  open = next
  for (const listener of [...listeners]) listener()
}

/** Opens the dialog for the cursor of `editor` (the toolbar's, the selection menu's and `/`'s action). */
export function openInsertEars(documentId: string, editor: Pick<Editor, 'state'>, kind?: string) {
  setOpen({ documentId, place: criteriaPlaceAt(editor.state), language: languageOfDocument(editor.state.doc, 'en', kind === 'feature' ? 'feature' : 'requirements') })
}

function useOpenMenu(documentId: string): OpenMenu | null {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
    () => null,
  )
  return current?.documentId === documentId ? current : null
}

/**
 * Whether the action shows: a requirements document someone is editing, or, with `specs.full_depth`, the page of a feature
 * (DPH-1). A suggestion holds text, not a new item of a list.
 */
export function insertEarsVisible(ctx: Pick<SpecDocumentContext, 'kind' | 'mode' | 'editor' | 'orgId'>, store: Pick<FlagsStore, 'isSetOn'> = flagsStore): boolean {
  const hasRequirements = ctx.kind === 'requirements' || (ctx.kind === 'feature' && store.isSetOn(ctx.orgId, 'specs.full_depth'))
  return hasRequirements && ctx.mode === 'editing' && Boolean(ctx.editor?.isEditable)
}

export const insertEarsSlashKey = new PluginKey('specInsertEarsSlash')

/**
 * `/` typed in an empty line inside a requirement's acceptance criteria opens the dialog instead of writing `/`; on the page
 * of a feature while `isFeatureOn` says so.
 */
export function insertEarsSlashPlugin(documentId: string, onOpen: (place: CriteriaPlace, language: SpecLanguage) => void = (place, language) => setOpen({ documentId, place, language }), isFeatureOn?: () => boolean): Plugin {
  return new Plugin({
    key: insertEarsSlashKey,
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== '/' || from !== to || !view.editable || isSuggesting(view.state) || isFeatureOn?.() === false) return false
        const $from = view.state.doc.resolve(from)
        if (!$from.parent.isTextblock || $from.parent.content.size !== 0) return false
        const place = criteriaPlaceAt(view.state, from)
        if (!place) return false
        onOpen(place, languageOfDocument(view.state.doc, 'en', isFeatureOn ? 'feature' : 'requirements'))
        return true
      },
    },
  })
}

/** The dialog of one editor; rendered by the document page, open while `openInsertEars` says so. */
export function InsertEarsHost({ documentId, editor }: { documentId: string; editor: Editor | null }) {
  const menu = useOpenMenu(documentId)
  // the `/` entry is one of the editor's own plugins (`specPageExtensions`)

  useEffect(() => () => {
    if (open?.documentId === documentId) setOpen(null)
  }, [documentId])

  if (!menu || !editor) return null
  const close = () => {
    setOpen(null)
    if (!editor.isDestroyed) editor.view.focus()
  }
  return (
    <InsertEarsDialog
      place={menu.place}
      language={menu.language}
      onClose={close}
      onInsert={(text) => {
        if (editor.isDestroyed || !editor.isEditable) return close()
        // the cursor may have moved, or others typed, since the dialog opened: find the place again
        const place = criteriaPlaceAt(editor.state, menu.place?.fillAt ?? editor.state.selection.from) ?? menu.place
        if (place) editor.view.dispatch(insertEarsCriterion(editor.state, place, text))
        close()
        if (place) revealRange(editor, editor.state.selection)
      }}
    />
  )
}

export interface InsertEarsDialogProps {
  place: CriteriaPlace | null
  /** The document's language (LNG-3). */
  language?: SpecLanguage
  onInsert(text: string): void
  onClose(): void
}

export function InsertEarsDialog({ place, language = 'en', onInsert, onClose }: InsertEarsDialogProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [pattern, setPattern] = useState<EarsPatternId>('event')
  const [fields, setFields] = useState<EarsFields>({})
  const help = useWordHelp('criterion', true)
  const close = () => {
    help.seen()
    onClose()
  }

  useEffect(() => {
    const dialog = ref.current
    showDialog(dialog)
    return () => dialog?.close()
  }, [])

  const text = earsCriterionText(pattern, fields, language)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!place) return
    help.seen()
    onInsert(text)
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      className={`${DIALOG_SURFACE} max-w-xl overflow-hidden`}
      data-insert-ears=""
      data-insert-ears-language={language}
    >
      <form noValidate onSubmit={submit} className={DIALOG_SCROLL_LAYOUT}>
        <DialogSections
          titleId={`${id}-title`}
          title={t('specs.productDocs.insertEars.title')}
          beside={help.button}
          actions={(
            <>
              <SecondaryButton onClick={close}>{t('specs.productDocs.insertEars.cancel')}</SecondaryButton>
              {place && <PrimaryButton type="submit" data-insert-ears-submit="">{t('specs.productDocs.insertEars.insert')}</PrimaryButton>}
            </>
          )}
        >
          {help.card}
          {!place ? (
            <p className="text-label-sm" data-insert-ears-nowhere="">{t('specs.productDocs.insertEars.nowhere')}</p>
          ) : (
            <>
              <p className="text-label-sm text-foreground/70" data-insert-ears-where={place.number} data-insert-ears-id={place.criterionId}>
                {isStableRequirementId(place.requirementId)
                  ? t('specs.productDocs.insertEars.whereId', { id: place.criterionId, requirement: place.requirement })
                  : t('specs.productDocs.insertEars.where', { number: place.number, requirement: place.requirement })}
              </p>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-label-sm font-medium">{t('specs.productDocs.insertEars.pattern')}</legend>
                {earsPatterns(language).map((p) => (
                  <label key={p.id} className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 has-[:checked]:border-accent" data-ears-pattern={p.id}>
                    <input type="radio" name={`${id}-pattern`} value={p.id} checked={pattern === p.id} onChange={() => setPattern(p.id)} className="mt-1" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-label-sm font-medium">{t(`specs.ears.pattern.${p.id}`)}</span>
                      <span className="text-label-sm text-foreground/70">{t(`specs.productDocs.insertEars.description.${p.id}`)}</span>
                      <code lang={language} className="break-words font-mono text-label-sm text-foreground/70">{p.example}</code>
                    </span>
                  </label>
                ))}
              </fieldset>
              <div className="flex flex-col gap-2">
                {partsOf(pattern, language).map((field) => (
                  <div key={field} className="flex flex-col gap-1">
                    <label htmlFor={`${id}-${field}`} className="text-label-sm font-medium">{t(`specs.productDocs.insertEars.field.${field}`)}</label>
                    <input
                      id={`${id}-${field}`}
                      value={fields[field] ?? ''}
                      lang={language}
                      maxLength={500}
                      onChange={(event) => setFields({ ...fields, [field]: event.target.value })}
                      className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      data-ears-field={field}
                    />
                  </div>
                ))}
                <p className="text-label-sm text-foreground/70">{t('specs.productDocs.insertEars.emptyParts')}</p>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-label-sm font-medium">{t('specs.productDocs.insertEars.preview')}</span>
                <code lang={language} className="break-words rounded-md bg-foreground/[0.04] p-2 font-mono text-label-sm" data-insert-ears-preview="">{place.writtenIds ? `- ${criterionItemText(place, text)}` : `${place.number}. ${text}`}</code>
              </div>
            </>
          )}
        </DialogSections>
      </form>
    </dialog>
  )
}
