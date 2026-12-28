/** The form for a connection to a ready system, such as Todoist: what this system wants to know, how the area signs in, and what of it the area allows. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { loadApp } from '@nexgile/agent-connectors/catalogue'
import { setUpPage, type SignInWay } from '@nexgile/agent-connectors/settings'
import { withSettings } from '@nexgile/agent-connectors/calls'
import { type ComponentType, useId, useMemo, useState } from 'react'
import { type Draft, linesOf } from '../../http-services/form.ts'
import { ConnectionForm, type ConnectionFormProps } from '../../http-services/pages/ConnectionForm.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { nameFor } from '../../systems/pages/SetUp.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import { LongText } from '../../http-services/pages/Fields.tsx'
import { type Bound, boundsOf, draftForApp, formOfApp, listOf, type Rules, rulesIn, withList, withRules, wordsOfApp } from '../app-form.ts'
import { type Entry, TickList } from './TickList.tsx'

type AppFormProps = Omit<ConnectionFormProps, 'kind' | 'words' | 'of' | 'before' | 'more' | 'proposed'> & { app: string }

/** The description of a system is loaded when somebody needs it, as the code of a page is. */
export function AppForm({ app, ...props }: AppFormProps) {
  const page = useMemo(
    () => ({
      path: `connections/form/${app}`,
      load: async (): Promise<ComponentType<Omit<AppFormProps, 'app'>>> => {
        const description = await loadApp(app)
        return (rest) => (description ? <Known app={description} {...rest} /> : <Unknown />)
      },
    }),
    [app],
  )
  return <OpenPage page={page} {...props} />
}

function Unknown() {
  const { t } = useTexts()
  return <Notice>{t('connections.none.here.more')}</Notice>
}

function Known({ app, form: ofKind, start, settings, ...props }: Omit<AppFormProps, 'app'> & { app: AppDescription }) {
  const { language } = useTexts()
  const form = useMemo(() => formOfApp(ofKind, app), [ofKind, app])
  const words = useMemo(() => wordsOfApp(app, language), [app, language])
  const [first] = useState(() => start ?? { name: nameFor(app.id, namesIn(settings)), draft: draftForApp(form, app) })
  return (
    <ConnectionForm
      {...props}
      form={form}
      settings={settings}
      kind="app"
      of={app.id}
      words={words}
      start={first}
      before={(draft) => <OverThere app={app} draft={draft} />}
      more={(draft, set) => <Allowed app={app} draft={draft} set={set} />}
    />
  )
}
/** The names that an area has already for its connections. */
const namesIn = (settings: ConnectionFormProps['settings']): string[] => settings.filter(({ name, value, file }) => name.startsWith('connections.') && (value !== null || file !== null)).map(({ name }) => name.slice('connections.'.length))

/** Where somebody makes the key, or registers the Runtime as a program, before anything can be filled in here. */
function OverThere({ app, draft }: { app: AppDescription; draft: Draft }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const way = draft.way as SignInWay
  const { address: example, isExample } = setUpPage(app, way)
  const own = Object.fromEntries(Object.keys(app.settings ?? {}).flatMap((name) => (draft.values[`fields.${name}`]?.trim() ? [[name, draft.values[`fields.${name}`]!.trim()]] : [])))
  // once somebody has typed the name of the site, the address is the right one
  const isWhole = !isExample || Object.keys(own).length === Object.keys(app.settings ?? {}).length
  const page = isExample && isWhole ? withSettings(way === 'key' && app.sign_in.key ? app.sign_in.key.from : app.rights_page, own).replaceAll('{client}', '') : example
  const isLink = isWhole && /^https:\/\//.test(page) && URL.canParse(page)
  return (
    <div className="space-y-2 text-label">
      <p className="break-words">
        {t(way === 'key' ? 'connections.setUp.makeKey' : way === 'program' ? 'connections.setUp.program.register' : 'connections.setUp.back', { system: app.name, ...(way === 'key' && { key: app.sign_in.key!.title[language] }) })}{' '}
        {isLink ? (
          <a href={page} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            {t('connections.setUp.page', { system: app.name })}
          </a>
        ) : (
          t('connections.setUp.ownPage', { system: app.name, address: page })
        )}
      </p>
      {(way === 'area' || way === 'person') && <code className="block rounded-md border px-3 py-2 font-mono text-mono-ui break-all select-all">{`${location.origin}${address.base}connect/callback`}</code>}
    </div>
  )
}

/** Which actions the area allows, what may start work, and to which values a field is held. */
function Allowed({ app, draft, set }: { app: AppDescription; draft: Draft; set(next: Draft): void }) {
  const { t, language } = useTexts()
  const id = useId()
  const rules = rulesIn(draft)
  const isAll = rules.actions === null && rules.starts === null
  const [actions, starts] = [app.actions, app.starts ?? {}].map((all) => Object.entries(all).map(([one, { title }]): Entry => ({ id: one, title: title[language] })))
  const allow = (next: Partial<Rules>): void => set(withRules(draft, { actions: rules.actions ?? new Set(Object.keys(app.actions)), starts: rules.starts ?? new Set(Object.keys(app.starts ?? {})), ...next }))
  const bounds = boundsOf(app, rules)
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-title">
        {t('connect.app.what')}
      </h2>
      <div role="radiogroup" aria-labelledby={id}>
        {([true, false] as const).map((all) => (
          <label key={String(all)} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-all`} className="size-4 shrink-0" checked={isAll === all} onChange={() => (all ? set(withRules(draft, { actions: null, starts: null })) : allow({}))} />
            {t(all ? 'connect.app.all' : 'connect.app.some')}
          </label>
        ))}
      </div>
      {!isAll && <TickList label={t('connect.app.actions')} all={actions!} chosen={rules.actions} set={(next) => allow({ actions: next })} />}
      {!isAll && starts!.length > 0 && <TickList label={t('connect.app.starts')} all={starts!} chosen={rules.starts} set={(next) => allow({ starts: next })} />}
      {bounds.length > 0 && <Lists bounds={bounds} draft={draft} set={set} />}
    </section>
  )
}

/** `project of "Make a task": only these`. What needs a list, because nothing goes without one, stands there at once. */
function Lists({ bounds, draft, set }: { bounds: readonly Bound[]; draft: Draft; set(next: Draft): void }) {
  const { t, language } = useTexts()
  const isUrgent = (bound: Bound): boolean => bound.isNeeded || listOf(draft, bound).length > 0
  // what somebody writes does not move while they write
  const [first] = useState(() => new Set(bounds.filter(isUrgent).map(keyOf)))
  const [now, later] = [bounds.filter((one) => one.isNeeded || first.has(keyOf(one))), bounds.filter((one) => !one.isNeeded && !first.has(keyOf(one)))]
  const field = (bound: Bound) => <ListOf key={keyOf(bound)} bound={bound} title={bound.title[language]} values={listOf(draft, bound)} set={(values) => set(withList(draft, bound, values))} />
  return (
    <>
      {now.map(field)}
      {later.length > 0 && (
        <details>
          <summary className="flex min-h-9 items-center text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('connect.app.only.more')}</summary>
          <div className="space-y-4 pt-2">{later.map(field)}</div>
        </details>
      )}
    </>
  )
}
const keyOf = ({ id, field }: Bound): string => `${id}/${field}`

function ListOf({ bound: { id, field, isNeeded, isMailDomain }, title, values, set }: { bound: Bound; title: string; values: readonly string[]; set(values: string[]): void }) {
  const { t } = useTexts()
  // an empty line at the end is the beginning of the next one
  const [text, setText] = useState(values.join('\n'))
  const shown = linesOf(text).join('\n') === values.join('\n') ? text : values.join('\n')
  return (
    <Field field={`only.${id}.${field}`} label={t(isMailDomain ? 'connect.app.only.domains' : 'connect.app.only', { action: title, field })} hint={t(isNeeded ? 'connect.app.only.needed' : 'connect.app.only.hint')} error={null}>
      {(shared) => (
        <LongText
          given={shared}
          value={shown}
          set={(next) => {
            setText(next)
            set(linesOf(next))
          }}
          hasFile={false}
        />
      )}
    </Field>
  )
}
