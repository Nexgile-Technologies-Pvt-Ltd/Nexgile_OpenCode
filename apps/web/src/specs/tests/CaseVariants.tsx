/**
 * For which variants of the project a test case is, on the case's page (SCP-10), and its latest result for each: a run is
 * made for one variant, so the same case can pass for one and fail for another.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Split } from 'lucide-react'
import type { SpecVariantMark, TestCase, TestCaseVariantResult } from '@nexgile/platform-client'
import { holdsFor, VariantIndex, variantKey, type ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { testRunPath } from '../paths'
import { MarkFields, markFormOf, markOfForm } from '../variants/fields'
import { markWords, oneName } from '../variants/model'
import type { CaseFault } from './model'
import { FieldFault, ResultBadge } from './parts'

export interface VariantLine {
  codes: readonly string[]
  /** Null for a variant that no run was made for. */
  latest: TestCaseVariantResult | null
}

/** The results by variant, and each variant that the case is for and no run was. */
export function variantLines({ variants: mark, variantResults }: Pick<TestCase, 'variants' | 'variantResults'>, variants: ProjectVariants): VariantLine[] {
  const index = new VariantIndex(variants)
  const seen = new Set(variantResults.flatMap((r) => r.variant).map(variantKey))
  const untested = variants
    .flatMap((d) => d.variants.map((v) => v.code))
    .filter((code) => !seen.has(variantKey(code)) && holdsFor(mark ?? undefined, index, index.chosen([code])!) !== 'no')
  return [...variantResults.map((latest) => ({ codes: latest.variant, latest })), ...untested.map((code) => ({ codes: [code], latest: null }))]
}

export interface CaseVariantsProps {
  orgSlug: string
  projectKey: string
  testCase: TestCase
  variants: ProjectVariants
  canEdit: boolean
  saving: boolean
  fault: CaseFault | undefined
  now: number
  onSave(variants: SpecVariantMark | null): void
}

export function CaseVariants({ orgSlug, projectKey, testCase, variants, canEdit, saving, fault, now, onSave }: CaseVariantsProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<ReturnType<typeof markFormOf> | null>(null)
  const [isEmpty, setEmpty] = useState(false)
  const lines = variantLines(testCase, variants)
  const close = () => {
    setForm(null)
    setEmpty(false)
  }
  return (
    <section aria-labelledby={`${id}-h`} className="flex min-w-0 flex-col gap-3" data-case-variants={testCase.variants ? testCase.variants.kind : 'all'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-h`} className="flex min-w-0 items-center gap-2 text-label-lg font-semibold"><Split aria-hidden="true" className="size-4 shrink-0 text-accent" />{t('specs.variants.tests.title')}</h2>
        {canEdit && variants.length > 0 && !form && (
          <SecondaryButton className="gap-1.5 px-3 text-label-sm" onClick={() => setForm(markFormOf(testCase.variants, variants))} aria-label={t('specs.tests.page.editSection', { section: t('specs.variants.tests.title') })} data-case-edit="variants">
            <Pencil aria-hidden="true" className="size-3.5" />
            {t('specs.tests.page.edit')}
          </SecondaryButton>
        )}
      </div>
      {form ? (
        <form
          className="flex min-w-0 flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            const mark = markOfForm(form)
            if (mark === undefined) return setEmpty(true)
            onSave(mark)
            close()
          }}
        >
          <MarkFields variants={variants} form={form} onChange={(next) => (setForm(next), setEmpty(false))} empty={isEmpty} disabled={saving} legend={t('specs.variants.tests.whomFor')} />
          <div className="flex flex-wrap items-center gap-2">
            <PrimaryButton type="submit" disabled={saving} data-case-save="variants">{t('specs.tests.page.save')}</PrimaryButton>
            <SecondaryButton onClick={close}>{t('specs.tests.page.discard')}</SecondaryButton>
          </div>
        </form>
      ) : (
        <p className="text-label-sm wrap-anywhere" dir="auto" data-case-variants-for="">{markWords(testCase.variants, variants, t)}</p>
      )}
      <FieldFault id={`${id}-fault`} fault={fault} />
      {lines.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.variants.tests.results')}>
          {lines.map(({ codes, latest }) => (
            <li key={codes.join(',')} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5 text-label-sm" data-case-variant={codes.join(',')} data-case-variant-result={latest?.result ?? 'untested'}>
              <span className="min-w-0 flex-1 basis-32 font-medium wrap-anywhere" dir="auto">{oneName(codes, variants)}</span>
              <ResultBadge result={latest?.result ?? 'untested'} />
              {latest && <ShellLink href={testRunPath(orgSlug, projectKey, latest.runId)} className="min-w-0 break-words underline-offset-2 hover:underline"><span {...nameProps(latest.runName, 200)} /></ShellLink>}
              {latest?.finishedAt && <time dateTime={latest.finishedAt} className="text-foreground/70">{relativeTime(latest.finishedAt, now, i18n.language) ?? ''}</time>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
