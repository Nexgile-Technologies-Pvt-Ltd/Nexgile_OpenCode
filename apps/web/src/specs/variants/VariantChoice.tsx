/**
 * For which variant a file is made (SCP-10): beside the buttons that download a page's documents, and in the dialog of a
 * Word file or a PDF. Nothing for a project without variants, and for people who may not read them (`projectId` null).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { VariantIndex } from '@nexgile/spec-model/variant-marks'
import { platform } from '../../shell/platform'
import { VariantSelects } from './fields'
import { variantOfSearch } from './model'
import { useProjectVariants } from './project-variants'

export interface VariantChoice {
  /** One code of each dimension at most; none for the common text with its marks. */
  codes: readonly string[]
  field: ReactNode
}

/** `start`: what is chosen at first; `shown`: the variant that the page shows. */
export function useVariantChoice(orgId: string, projectId: string | null, { client = platform, disabled = false, start = [], shown = false }: { client?: Pick<PlatformClient, 'call'>; disabled?: boolean; start?: readonly string[]; shown?: boolean } = {}): VariantChoice {
  const { t } = useTranslation()
  const variants = useProjectVariants(orgId, projectId, client)
  const [chosen, setChosen] = useState<readonly string[] | null>(null)
  if (variants.length === 0) return { codes: [], field: null }
  const index = new VariantIndex(variants)
  // a variant that somebody took away meanwhile is chosen no more
  const codes = (chosen ?? (shown && typeof window !== 'undefined' ? variantOfSearch(window.location.search, variants) : start)).filter((code) => index.find(code))
  return {
    codes,
    field: (
      <div role="group" aria-label={t('specs.variants.download.label')} className="flex min-w-0 flex-wrap items-center gap-2" data-variant-choice={codes.join(',')}>
        <VariantSelects variants={variants} codes={codes} onChange={setChosen} none={t('specs.variants.download.all')} label={t('specs.variants.download.label')} disabled={disabled} />
      </div>
    ),
  }
}
