/** `areas/<area>/connections/new-database` and `connections/database/<name>`: a database that agents may read, where it is and how the Runtime signs in there (docs/agents/databases.md). */
import { useMemo } from 'react'
import type { Answer } from '../../api/client.ts'
import { mayConnect } from '../../http-services/address.ts'
import { formOf } from '../../http-services/form.ts'
import { ReadPage, SavedPage, Shown } from '../../http-services/pages/SavedPage.tsx'
import { CertificateLine } from '../../http-services/pages/Secret.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { choiceWords, fieldWords, wayWords } from '../../http-services/words.ts'
import { type AreaOfMe, type ConsolePageProps, maySee } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { cataloguePath } from '../../systems/address.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { databasePath } from '../address.ts'
import { cardsOf } from '../cards.ts'
import { databaseField, databaseWay } from '../words.ts'
import { Cards } from './Cards.tsx'
import { DatabaseForm, type DatabaseFormProps } from './DatabaseForm.tsx'

type Shared = Pick<ConsolePageProps, 'area' | 'me'>
type Forms = Answer<'connections.forms'>

export function Database({ area, me, rest: [part, given] }: ConsolePageProps) {
  const name = part === 'database' ? (given ?? null) : null
  const rest = { area, me }
  if (name !== null) return mayConnect(area) ? <Changeable key={name} name={name} {...rest} /> : <Readable key={name} name={name} area={area} />
  return mayConnect(area) ? <NewOne {...rest} /> : <Closed area={area} />
}

const Back = ({ area }: { area: string }) => {
  const { t } = useTexts()
  return (
    <Link to={cataloguePath(area)} className="mb-2 inline-flex min-h-8 items-center gap-1 text-label text-secondary underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t('connections.title')}
    </Link>
  )
}

const About = () => {
  const { t } = useTexts()
  return <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('database.new.about')}</p>
}

function Closed({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  return (
    <Page title={t('database.new')} of={t('connections.title')} above={<Back area={area.id} />}>
      <Notice>{t(maySee({ needs: 'connections.save' }, area.roles) ? 'connect.closed.off' : 'connect.closed')}</Notice>
    </Page>
  )
}

/** The form for a database of this system. Null: this Runtime cannot read it. */
function formFor(forms: Forms, system: string): DatabaseFormProps['form'] | null {
  const form = formOf(forms, 'sql', system)
  return form?.system ? { ...form, system: form.system } : null
}

function NewOne({ area, me }: Shared) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const titles = useMemo(() => new Map((forms.data?.forms ?? []).flatMap(({ system }) => (system ? [[system.id, system.title] as const] : []))), [forms.data])
  const cards = useMemo(() => cardsOf([...titles.keys()]), [titles])
  const asked = address.query().get('system')
  const form = useMemo(() => (forms.data && asked !== null ? formFor(forms.data, asked) : null), [forms.data, asked])
  const { known, settings, proposals } = useSettings(area, me, () => {})
  const choose = (system: string): void => address.go(databasePath(area.id, null, system), { replace: true })
  const card = cards.find(({ systems }) => asked !== null && systems.includes(asked))
  return (
    <Page title={t('database.new')} of={t('connections.title')} above={<Back area={area.id} />} known={forms}>
      <About />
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

function Changeable({ area, me, name }: Shared & { name: string }) {
  const known = useAnswer('connections.get', { params: { area: area.id, connection: name } })
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const system = String(known.data?.settings.system ?? '')
  const form = useMemo(() => forms.data && formFor(forms.data, system), [forms.data, system])
  return (
    <SavedPage area={area} me={me} name={name} known={known} above={<Back area={area.id} />} list={cataloguePath(area.id)}>
      {(data, now) =>
        data.kind === 'sql' && data.from === 'page' ? (
          <KnownPart known={forms} isSecond>
            {form && (
              <div className="max-w-6xl">
                {/* another system is another database: the form and what somebody typed into it begin anew */}
                <DatabaseForm key={system} {...now} form={form} held={data}>
                  <CertificateLine {...data} />
                </DatabaseForm>
              </div>
            )}
          </KnownPart>
        ) : (
          <Shown area={area} data={data}>
            <DatabaseShown held={data} />
          </Shown>
        )
      }
    </SavedPage>
  )
}

function Readable({ area, name }: { area: AreaOfMe; name: string }) {
  const known = useAnswer('connections.get', { params: { area: area.id, connection: name } })
  return (
    <ReadPage area={area} name={name} known={known} above={<Back area={area.id} />}>
      {(data) => (
        <Shown area={area} data={data}>
          <DatabaseShown held={data} />
        </Shown>
      )}
    </ReadPage>
  )
}

/** What the settings say, for whoever may not change it here. */
function DatabaseShown({ held: { settings, test } }: { held: Pick<Held, 'settings' | 'test'> }) {
  const { t } = useTexts()
  const system = String(settings.system ?? '')
  const lines = Object.entries(settings).map(([name, value]): [string, string] => {
    if (name === 'system') return [t('database.field.system'), visible(String(value))]
    if (name === 'sign_in') {
      const words = (databaseWay(system, String(value)) ?? wayWords(String(value))).label
      return [t('database.signIn'), words ? t(words) : visible(String(value))]
    }
    const [label, choice] = [(databaseField(system, name) ?? fieldWords(name)).label, choiceWords(name, String(value))]
    return [label ? t(label) : visible(name), choice ? t(choice) : visible(String(value))]
  })
  return (
    <section className="rounded-lg border bg-paper p-4" aria-labelledby="where">
      <h2 id="where" className="mb-3 text-title">
        {t('connect.where')}
      </h2>
      <dl className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
        {[...lines, ...(test ? [[t('connect.test'), t('connect.yes')] as [string, string]] : [])].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-label text-secondary">{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
