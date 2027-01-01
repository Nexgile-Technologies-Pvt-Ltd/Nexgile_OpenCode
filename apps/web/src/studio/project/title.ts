/**
 * The title of the tab in Studio: what is open, the view and the project, so that tabs and the history of the browser can be told apart. The
 * shell adds the organisation, and a screen reader hears each new title (`shell/titles.ts`).
 */
import { createContext, useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { shortName } from '../../shell/display'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { shellTitle, useWholeTitle } from '../../shell/titles'

/** "Rules · Refund a customer": the view and its project. */
const OfView = createContext<string | null>(null)
export const TitleOfView = OfView.Provider
export const titleOfView = (view: string, project: string): string => `${view} · ${shortName(written(project))}`

function useStudioTitle(title: string | null): void {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  useWholeTitle(title && shellTitle(title, t('web.shell.productName'), org?.name))
}

/** For the page of the project, around its views. */
export const useViewTitle = (title: string): void => useStudioTitle(title)

/**
 * For what is open in a view. Null: the view itself. Undefined: it is not read yet, and the title waits for its name, so that who goes from
 * one entry to the next does not hear the name of the view in between.
 */
export function useNameInTitle(name: string | null | undefined): void {
  const view = useContext(OfView)
  const [kept, setKept] = useState<string | null>(null)
  if (name !== undefined && name !== kept) setKept(name)
  useStudioTitle(kept && view ? `${shortName(written(kept))} · ${view}` : null)
}

/** For a page of its own about one entry, such as an agent or a person: its name stands in front of what the page is, as soon as it is read. */
export const useEntryTitle = (name: string | null | undefined, page: string): void => useStudioTitle(name ? `${shortName(written(name))} · ${page}` : page)
