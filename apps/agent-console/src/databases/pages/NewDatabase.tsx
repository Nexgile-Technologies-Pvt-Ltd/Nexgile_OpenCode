/** `connections/new-database`: a further database that agents may read. The cards say which there are, and the form of the chosen one stands below (docs/agents/databases.md). */
import { type ReactNode, useMemo } from 'react'
import type { Answer } from '../../api/client.ts'
import { freeName, useTaken } from '../../connections/names.ts'
import { formOf } from '../../http-services/form.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { Page } from '../../ui/Page.tsx'
import { cameFrom } from '../../connections/address.ts'
import { databasePath } from '../address.ts'
import { cardsOf, databasesOf } from '../cards.ts'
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
  const leadOn = useWayOn()
  usePlace()
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const titles = useMemo(() => databasesOf(forms.data?.forms ?? []), [forms.data])
  const cards = useMemo(() => cardsOf([...titles.keys()]), [titles])
  const asked = address.query().get('system')
  /** What a release calls it. */
  const wanted = address.query().get('name')
  const back = cameFrom(area.id, address.query())?.back ?? null
  const form = useMemo(() => (forms.data && asked !== null ? formFor(forms.data, asked) : null), [forms.data, asked])
  const { known, settings, proposals } = useSettings(area, me, () => {})
  const taken = useTaken(area.id, settings)
  const choose = (system: string): void => address.go(databasePath(area.id, null, system, { name: wanted, back }), { replace: true })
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
            {...(wanted !== null && { proposed: freeName(wanted, taken) })}
            proposals={proposals}
            at={known.at}
            refresh={() => void known.refresh()}
            onSaved={(name) => leadOn(databasePath(area.id, name, null, { back }))}
          />
        )}
      </div>
    </Page>
  )
}
