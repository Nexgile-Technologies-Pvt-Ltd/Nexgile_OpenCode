/** The form for a connection to a ready system, such as Todoist: what this system wants to know, how the area signs in, and what of it the area allows. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { loadApp } from '@nexgile/agent-connectors/late'
import type { SignInWay } from '@nexgile/agent-connectors/settings'
import { type ComponentType, useId, useMemo, useState } from 'react'
import { type Draft, linesOf } from '../../http-services/form.ts'
import { ConnectionForm, type ConnectionFormProps } from '../../http-services/pages/ConnectionForm.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { OverThere } from '../../systems/pages/OverThere.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import { LongText } from '../../http-services/pages/Fields.tsx'
import { asksFewer, asksNobodyIn, type Bound, boundsOf, draftForApp, formOfApp, isUnmarkedCopy, listOf, type Rules, rulesIn, waitingIn, withList, withNobodyAsked, withRules, wordsOfApp, worksForMore } from '../app-form.ts'
import { freeName } from '../names.ts'
import { type Entry, TickList } from './TickList.tsx'

type AppFormProps = Omit<ConnectionFormProps, 'kind' | 'words' | 'of' | 'lacks' | 'looser' | 'before' | 'more' | 'proposed'> & { app: string }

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

function Known({ app, form: ofKind, start, ...props }: Omit<AppFormProps, 'app'> & { app: AppDescription }) {
  const { t, language } = useTexts()
  const form = useMemo(() => formOfApp(ofKind, app), [ofKind, app])
  const words = useMemo(() => wordsOfApp(app, language), [app, language])
  const draft = useMemo(() => draftForApp(form, app), [form, app])
  return (
    <ConnectionForm
      {...props}
      form={form}
      kind="app"
      of={app.id}
      words={words}
      start={start ?? { name: freeName(app.id, props.taken ?? []), draft }}
      lacks={(draft) => new Map(isUnmarkedCopy(draft) ? [['test', t('connect.app.madeUp.test')]] : [])}
      looser={(before, now) => (worksForMore(before, now) ? 'connect.app.second' : asksFewer(before, now) ? 'connect.app.nobody.second' : null)}
      before={(draft) => <PageOver app={app} draft={draft} />}
      more={(draft, set) => <Allowed app={app} draft={draft} set={set} />}
    />
  )
}
/** What somebody has typed as the name of the site stands in the address of the page over there. */
function PageOver({ app, draft }: { app: AppDescription; draft: Draft }) {
  const typedIn = (place: string): string => (draft.values[place] ?? '').trim()
  const own = Object.fromEntries(Object.keys(app.settings ?? {}).map((name) => [name, typedIn(`fields.${name}`)]))
  return (
    <div className="space-y-2">
      <OverThere as="div" app={app} way={draft.way as SignInWay} own={own} typed={{ client: typedIn(`${draft.way}.client_id`), madeUp: typedIn('made_up') }} chosen={rulesIn(draft)} />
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
  const waiting = waitingIn(app, rules).map((one): Entry => ({ id: one, title: app.actions[one]!.title[language] }))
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
      {waiting.length > 0 && (
        <TickList
          label={t('connect.app.nobody')}
          hint={t('connect.app.nobody.hint')}
          all={waiting}
          chosen={asksNobodyIn(draft)}
          set={(next) => set(withNobodyAsked(draft, next))}
        />
      )}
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

const ONLY = { values: 'connect.app.only', mail_domains: 'connect.app.only.domains', paths: 'connect.app.only.paths' } as const
function ListOf({ bound: { id, field, isNeeded, of }, title, values, set }: { bound: Bound; title: string; values: readonly string[]; set(values: string[]): void }) {
  const { t } = useTexts()
  // an empty line at the end is the beginning of the next one
  const [text, setText] = useState(values.join('\n'))
  const shown = linesOf(text).join('\n') === values.join('\n') ? text : values.join('\n')
  return (
    <Field field={`only.${id}.${field}`} label={t(ONLY[of], { action: title, field })} hint={t(isNeeded ? 'connect.app.only.needed' : 'connect.app.only.hint')} error={null}>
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
