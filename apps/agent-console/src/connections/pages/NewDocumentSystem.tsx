/** `connections/new-connection?kind=document_system`: an account with which knowledge bases read SharePoint, Google Drive, Confluence or Notion. The form of the chosen one stands below the cards. */
import { type ReactNode, useMemo } from 'react'
import { Cards } from '../../databases/pages/Cards.tsx'
import { formOf } from '../../http-services/form.ts'
import { SystemMark } from '../../knowledge/pages/SystemMark.tsx'
import type { ConsolePageProps } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Page } from '../../ui/Page.tsx'
import { addPath, cameFrom } from '../address.ts'
import { moreOf } from '../document-systems.ts'
import { About, Choose } from './AddConnection.tsx'
import { DocumentSystemForm } from './DocumentSystemForm.tsx'
import { useNew } from './NewConnection.tsx'

export function NewDocumentSystem({ area, me, above }: Pick<ConsolePageProps, 'area' | 'me'> & { above: ReactNode }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const shared = useNew({ area, me })
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const titles = useMemo(() => new Map((forms.data?.forms ?? []).flatMap(({ kind, system }) => (kind === 'document_system' && system ? [[system.id, system.title] as const] : []))), [forms.data])
  const cards = useMemo(() => [...titles.keys()].map((system) => ({ systems: [system] as const, title: null, ways: moreOf(system) })), [titles])
  const asked = address.query().get('system')
  const form = useMemo(() => (forms.data && asked !== null ? formOf(forms.data, 'document_system', asked) : null), [forms.data, asked])
  // the area has no knowledge bases, so nothing would read with it
  if (forms.data && titles.size === 0) return <Choose area={area} above={above} />
  return (
    <Page title={t('connect.documents.new')} of={t('connections.title')} above={above} known={forms}>
      <About>{t('connect.documents.new.about')}</About>
      <div className="max-w-6xl space-y-4">
        <Cards
          cards={cards}
          titles={titles}
          chosen={form && asked}
          onChoose={(system) => address.go(addPath(area.id, { kind: 'document_system', system, back: cameFrom(area.id, address.query())?.back }), { replace: true })}
          label={t('connect.documents.which')}
          mark={(system) => <SystemMark system={system} />}
        />
        {form?.system && <DocumentSystemForm key={asked} {...shared} form={{ ...form, system: form.system }} />}
      </div>
    </Page>
  )
}
