/** RPL-9: whether the project of this page can only be read by everybody, because its system was switched off. `ProjectFrame` says it. */
import { createContext, useContext } from 'react'
import { useTranslation } from 'react-i18next'

export const OnlyRead = createContext(false)

/** What stands in the place of who can do something, where nobody can; null while somebody can. */
export function useOnlyReadWords(): string | null {
  const { t } = useTranslation()
  return useContext(OnlyRead) ? t('specs.closing.note.onlyRead') : null
}
