/** `connections/new-database`: a further database that agents may read. The cards say which there are, and the form of the chosen one stands below (docs/agents/databases.md). */
import { type ReactNode, useMemo } from 'react'
import type { Answer } from '../../api/client.ts'
import { useTaken } from '../../connections/names.ts'
import { formOf } from '../../http-services/form.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Page } from '../../ui/Page.tsx'
import { databasePath } from '../address.ts'
import { cardsOf } from '../cards.ts'
import { Cards } from './Cards.tsx'
import { DatabaseForm, type DatabaseFormProps } from './DatabaseForm.tsx'

/** The form for a database of this system. Null: this Runtime cannot read it. */
export function formFor(forms: Answer<'connections.forms'>, system: string): DatabaseFormProps['form'] | null {
  const form = formOf(forms, 'sql', system)
  return form?.system ? { ...form, system: form.system } : null
}

export function NewDatabase({ area, me, above }: Pick<ConsolePageProps, 'area' | 'me'> & { above: ReactNode }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const titles = useMemo(() => new Map((forms.data?.forms ?? []).flatMap(({ system }) => (system ? [[system.id, system.title] as const] : []))), [forms.data])
  const cards = useMemo(() => cardsOf([...titles.keys()]), [titles])
  const asked = address.query().get('system')
  const form = useMemo(() => (forms.data && asked !== null ? formFor(forms.data, asked) : null), [forms.data, asked])
  const { known, settings, proposals } = useSettings(area, me, () => {})
  const taken = useTaken(area.id, settings)
  const choose = (system: string): void => address.go(databasePath(area.id, null, system), { replace: true })
  const card = cards.find(({ systems }) => asked !== null && systems.includes(asked))
  return (
    <Page title={t('database.new')} of={t('connections.title')} above={above} known={forms}>
      <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('database.new.about')}</p>
      <div className="max-w-6xl space-y-4">
        <Cards cards={cards} titles={titles} chosen={form && asked} onChoose={choose} />
        {form && (
          <DatabaseForm
            key={asked}
            area={area}
            me={me}
            form={form}
            systems={(card?.systems ?? []).map((id) => ({ id, title: titles.get(id) ?? id }))}
            chooseSystem={choose}
            held={null}
            name={null}
            settings={settings}
            taken={taken}
            proposals={proposals}
            at={known.at}
            refresh={() => void known.refresh()}
            onSaved={(name) => address.go(databasePath(area.id, name))}
          />
        )}
      </div>
    </Page>
  )
}
