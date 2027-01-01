/** A document of Knowledge on which an entry of the map rests (DRF-3): where it is opened, and the page on which a sentence stands. */
import { written } from '@nexgile/agent-spec/signs'
import type { TFunction } from 'i18next'
import { formatNumber } from '../format'
import { useFlag } from '../shell/flags'
import { useShellPath } from '../shell/router'
import { KNOWLEDGE_PASSAGES_FLAG } from '../specs/knowledge/text-blocks'
import { knowledgeFileHref } from '../specs/paths'

const PAGE = /^page (\d{1,6})$/
/** "page 12". Any other place stands as its document has it. */
export function pageWords(t: TFunction, place: string): string {
  const page = PAGE.exec(place)?.[1]
  return page === undefined ? written(place) : t('companyMap.paper.page', { page: formatNumber(Number(page)) })
}

/** Null: the text of a document cannot be opened here. */
export function usePaperHref(orgId: string): (fileId: string, passage?: string | null) => string | null {
  const isOn = useFlag(KNOWLEDGE_PASSAGES_FLAG, orgId)
  const path = useShellPath()
  return (fileId, passage = null) => (isOn ? knowledgeFileHref(path, fileId, { passage }) : null)
}
