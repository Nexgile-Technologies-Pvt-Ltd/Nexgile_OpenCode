/**
 * An answer of a chat goes on in Specs or in Studio: its words are in the box of the start page, as if the person had typed
 * them on the first page (`home/draft.ts`), and nothing begins before they press the button there. An answer that is longer than the
 * box takes comes as a document.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { roleAllows, STUDIO_ASSISTANT_LIMITS, type OrgRole } from '@nexgile/platform-client'
import type { HostAnswerHandoff } from '@/host/types'
import { handOver, type HomeDraft } from '../../home/draft'
import { PRODUCTS, startPath } from '../../home/products'
import { useProductFlags } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { SPEC_DESCRIPTION_MAX } from '../../specs/new-spec-form'

type Place = 'specs' | 'studio'

const PLACES: Readonly<Record<Place, { label: string; chars: number }>> = {
  specs: { label: 'cloud.answer.toSpec', chars: SPEC_DESCRIPTION_MAX },
  studio: { label: 'cloud.answer.toRoutine', chars: STUDIO_ASSISTANT_LIMITS.messageChars },
}

export function draftOfAnswer(place: Place, answer: string, fileName: string): HomeDraft {
  const text = answer.trim()
  return text.length <= PLACES[place].chars ? { text } : { text: '', files: [new File([text], `${fileName}.md`, { type: 'text/markdown' })] }
}

/** Where a person with this role can go on: what is off, or what they may only read, is no place to begin. */
export function placesFor(role: OrgRole, on: { specsOn: boolean; studioOn: boolean }): Place[] {
  return [...(on.specsOn && roleAllows(role, 'specs.project.create') ? ['specs' as const] : []), ...(on.studioOn && roleAllows(role, 'studio.project.create') ? ['studio' as const] : [])]
}

/** The hook for one organisation, given to the shared app when it mounts. */
export function answerHandoffs({ orgId, slug, role }: { orgId: string; slug: string; role: OrgRole }): () => readonly HostAnswerHandoff[] {
  return function useAnswerHandoffs() {
    const { t } = useTranslation()
    const { specsOn, studioOn } = useProductFlags(orgId)
    return useMemo(() => placesFor(role, { specsOn, studioOn }).map((place) => ({
      id: place, label: t(PLACES[place].label), Icon: PRODUCTS[place].Icon,
      run: (answer: string) => {
        handOver(place, slug, draftOfAnswer(place, answer, t('cloud.answer.file')))
        navigateShell(startPath(slug, place))
      },
    })), [specsOn, studioOn, t])
  }
}
