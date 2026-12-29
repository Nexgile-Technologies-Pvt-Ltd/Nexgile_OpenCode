import { useTranslation } from 'react-i18next'
import { Link } from 'lucide-react'
import { copyText } from '../components/copy-text'
import { SaidProblem, useInDocumentMenu } from './document-menu'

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
      try {
        await copyText(`${window.location.origin}${window.location.pathname}`)
      } catch {
        throw new SaidProblem({ key: 'specs.pageBar.settings.copyFailed' })
      }
      return t('specs.pageBar.settings.copied')
    },
  }])
  return null
}
