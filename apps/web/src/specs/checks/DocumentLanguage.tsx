/**
 * LNG-3: the language of the open requirements document or bug report, at the top of the Checks tab, and the checks
 * that language does not have yet. A person who may edit the document chooses it: `language: de` in the front matter,
 * one edit of the shared document (`writeFrontMatterText`), so the others see it and Ctrl+Z undoes it. A document that
 * does not say its language shows the one it was read in: its own words', else the project's. Nothing is translated.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { frontMatterOfDoc } from '@nexgile/spec-editor'
import { EARS_LANGUAGES, frontMatterWithLanguage, isSpecLanguage, SPEC_LANGUAGES, type LanguageCheck, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { formatList } from '../../format'
import type { SpecDocumentContext } from '../editor/registries'
import { writeFrontMatterText } from '../product-docs/front-matter-guard'
import { panelAccess } from '../product-docs/panel-model'
import type { ChecksView } from './store'

const CHECK_KEYS: Record<LanguageCheck, string> = {
  vague: 'specs.productDocs.checks.language.check.vague',
  pronoun: 'specs.productDocs.checks.language.check.pronoun',
  compound: 'specs.productDocs.checks.language.check.compound',
  edgeCases: 'specs.productDocs.checks.language.check.edgeCases',
  quantities: 'specs.productDocs.checks.language.check.quantities',
  userStory: 'specs.productDocs.checks.language.check.userStory',
}

export function DocumentLanguage({ ctx, view }: { ctx: Partial<Pick<SpecDocumentContext, 'allowed' | 'mode' | 'editor'>>; view: Pick<ChecksView, 'language' | 'findings' | 'kind'> }) {
  const { t } = useTranslation()
  const id = useId()
  /** What was just chosen, until the checks have read the document in it. */
  const [chosen, setChosen] = useState<SpecLanguage | null>(null)
  const [failed, setFailed] = useState(false)
  const read = view.language?.language ?? null
  useEffect(() => setChosen(null), [read])
  if (!read || !view.language) return null
  const editor = ctx.editor ?? null
  const canEdit = ctx.mode !== undefined && panelAccess(ctx.mode, ctx.allowed ?? [], false) === 'edit' && editor !== null
  // a language the document names and nobody can read (`language: es`): shown as written until one is chosen
  const unknown = view.findings.find((f) => f.code === 'SPEC_LANGUAGE_UNKNOWN' && f.file === view.kind)?.values?.value
  const { unavailable } = view.language

  const choose = (value: string) => {
    if (!isSpecLanguage(value) || !editor || editor.isDestroyed) return
    const written = editor.isEditable && writeFrontMatterText(editor, frontMatterWithLanguage(frontMatterOfDoc(editor.state.doc) ?? '', value))
    setFailed(!written)
    if (written) setChosen(value)
  }

  return (
    <div className="flex flex-col gap-1 text-label-sm" data-document-language={read}>
      {canEdit ? (
        <>
          <label htmlFor={`${id}-language`} className="font-medium">{t('specs.productDocs.checks.language.label')}</label>
          <select
            id={`${id}-language`}
            className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
            value={chosen ?? (unknown !== undefined ? '' : read)}
            aria-describedby={`${id}-language-hint`}
            onChange={(event) => choose(event.target.value)}
            data-document-language-select=""
          >
            {unknown !== undefined && !chosen && <option value="" disabled>{t('specs.productDocs.checks.language.unknown', { value: unknown })}</option>}
            {SPEC_LANGUAGES.map((language) => <option key={language} value={language} lang={language}>{EARS_LANGUAGES[language].name}</option>)}
          </select>
          <p id={`${id}-language-hint`} className="text-foreground/70">{t('specs.productDocs.checks.language.hint')}</p>
        </>
      ) : (
        <p className="text-foreground/70">{t('specs.productDocs.checks.language.shown', { language: EARS_LANGUAGES[read].name })}</p>
      )}
      {failed && <p role="alert" className="text-destructive" data-document-language-failed="">{t('specs.productDocs.checks.language.failed')}</p>}
      {unavailable.length > 0 && (
        <p className="text-foreground/70" data-document-language-unavailable={unavailable.length}>
          {t('specs.productDocs.checks.language.unavailable', { count: unavailable.length, language: EARS_LANGUAGES[read].name, checks: formatList(unavailable.map((check) => t(CHECK_KEYS[check]))) })}
        </p>
      )}
    </div>
  )
}
