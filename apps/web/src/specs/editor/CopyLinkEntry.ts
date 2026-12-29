import { useTranslation } from 'react-i18next'
import { Link, TextCursorInput } from 'lucide-react'
import { copyText } from '../components/copy-text'
import { partHash } from '../contents/spec-tree'
import { SaidProblem, useInDocumentMenu } from './document-menu'
import { placeHere, placeName } from './place-here'
import type { SpecDocumentContext } from './registries'

async function copyAddress(hash = ''): Promise<void> {
  try {
    await copyText(`${window.location.origin}${window.location.pathname}${hash}`)
  } catch {
    throw new SaidProblem({ key: 'specs.pageBar.settings.copyFailed' })
  }
}

/** **Copy link** in the menu of a document (PGE-2): the address of the page, without what only this visit asked for. */
export function CopyLinkEntry() {
  const { t } = useTranslation()
  useInDocumentMenu('copy-link', [{
    id: 'copy-link',
    group: 'take',
    order: 90,
    icon: Link,
    label: t('specs.pageBar.settings.copyLink'),
    data: { 'data-copy-link': '' },
    onSelect: async () => {
      await copyAddress()
      return t('specs.pageBar.settings.copied')
    },
  }])
  return null
}

/** **Copy link to this place** (QAL, #1865): whoever sends "look at 2.1" sends the way there. It says which place it took. */
export function useCopyPlaceEntry({ editor, kind }: Pick<SpecDocumentContext, 'editor' | 'kind'>): void {
  const { t } = useTranslation()
  useInDocumentMenu('copy-place', [{
    id: 'copy-place',
    group: 'take',
    order: 91,
    icon: TextCursorInput,
    label: t('specs.pageBar.copyPlace'),
    data: { 'data-copy-place': '' },
    onSelect: async () => {
      const place = placeHere(editor, kind)?.anchor
      await copyAddress(place && partHash(place.id))
      if (!place) return t('specs.pageBar.copiedTop')
      return t('specs.pageBar.copiedPlace', { place: placeName(place) })
    },
  }])
}
