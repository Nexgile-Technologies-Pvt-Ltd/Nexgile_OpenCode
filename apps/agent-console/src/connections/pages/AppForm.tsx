/** The form for a connection to a ready system, such as Todoist: what this system wants to know, how the area signs in, and what of it the area allows. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { loadApp } from '@nexgile/agent-connectors/late'
import type { SignInWay } from '@nexgile/agent-connectors/settings'
import { type ComponentType, useEffect, useId, useMemo, useRef, useState } from 'react'
import { type Draft, linesOf } from '../../http-services/form.ts'
import { ConnectionForm, type ConnectionFormProps } from '../../http-services/pages/ConnectionForm.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { OverThere } from '../../systems/pages/OverThere.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import { LongText } from '../../http-services/pages/Fields.tsx'
import { allowedBy, asksFewer, asksNobodyIn, type Bound, boundsOf, draftForApp, formOfApp, heldAlike, isAlike, isUnmarkedCopy, listOf, listOfAll, neededIn, type Rules, rulesIn, sharedBy, toBeNamed, waitingIn, withListFor, withNobodyAsked, withRules, wordsOfApp, worksForMore } from '../app-form.ts'
import { freeName } from '../names.ts'
import { type Entry, TickList } from './TickList.tsx'

type AppFormProps = Omit<ConnectionFormProps, 'kind' | 'words' | 'of' | 'lacks' | 'looser' | 'before' | 'more'> & { app: string }

/** How many of the actions that have to be ticked are named beside "everything". */
const MOST_NAMED = 3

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

function Known({ app, form: ofKind, start, proposed, ...props }: Omit<AppFormProps, 'app'> & { app: AppDescription }) {
  const { t, language } = useTexts()
  const form = useMemo(() => formOfApp(ofKind, app), [ofKind, app])
  const words = useMemo(() => wordsOfApp(app, language), [app, language])
  const { address } = useConsole()
  // only a new one begins with what the release needs from which somebody came
  const [needed] = useState(() => (start ? null : neededIn(address.query())))
  const draft = useMemo(() => draftForApp(form, app, needed), [form, app, needed])
  return (
    <ConnectionForm
      {...props}
      form={form}
      kind="app"
      of={app.id}
      words={words}
      start={start ?? { name: proposed ?? freeName(app.id, props.taken ?? []), draft }}
      lacks={(draft) => new Map(isUnmarkedCopy(draft) ? [['test', t('connect.app.madeUp.test')]] : [])}
      looser={(before, now) => (worksForMore(before, now) ? 'connect.app.second' : asksFewer(before, now) ? 'connect.app.nobody.second' : null)}
      before={(draft) => <PageOver app={app} draft={draft} />}
      more={(draft, set) => <Allowed app={app} draft={draft} set={set} isNeeded={needed !== null} />}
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
function Allowed({ app, draft, set, isNeeded }: { app: AppDescription; draft: Draft; set(next: Draft): void; /** A release said what it needs. */ isNeeded: boolean }) {
  const { t, language } = useTexts()
  const id = useId()
  const rules = rulesIn(draft)
  const isAll = rules.actions === null && rules.starts === null
  // what somebody ticks does not move while they tick
  const [needed] = useState(() => (isNeeded ? { actions: new Set(rules.actions), starts: new Set(rules.starts) } : null))
  const named = toBeNamed(app)
  /** All of them stand in the list, with a note each. */
  const firstOf = (titles: string[]): string => (titles.length <= MOST_NAMED + 1 ? titles.join(', ') : t('connect.list.users.more', { names: titles.slice(0, MOST_NAMED).join(', '), count: titles.length - MOST_NAMED }))
  const [actions, starts] = [app.actions, app.starts ?? {}].map((all) => Object.entries(all).map(([one, { title }]): Entry => ({ id: one, title: title[language], ...(named.includes(one) && { note: t('connect.app.named') }) })))
  const allow = (next: Partial<Rules>): void => set(heldAlike(app, draft, withRules(draft, { actions: rules.actions ?? new Set(allowedBy(app, rules)), starts: rules.starts ?? new Set(Object.keys(app.starts ?? {})), ...next })))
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
      {isAll && named.length > 0 && <p className="text-label break-words text-secondary">{t('connect.app.all.but', { actions: firstOf(named.map((one) => app.actions[one]!.title[language])), some: t('connect.app.some') })}</p>}
      {!isAll && isNeeded && <p className="text-label break-words text-secondary">{t('connect.app.needed')}</p>}
      {!isAll && <TickList label={t('connect.app.actions')} all={actions!} chosen={rules.actions} needed={needed?.actions} set={(next) => allow({ actions: next })} />}
      {!isAll && starts!.length > 0 && <TickList label={t('connect.app.starts')} all={starts!} chosen={rules.starts} needed={needed?.starts} set={(next) => allow({ starts: next })} />}
      {waiting.length > 0 && (
        <TickList
          label={t('connect.app.nobody')}
          hint={t('connect.app.nobody.hint')}
          all={waiting}
          chosen={asksNobodyIn(draft)}
          set={(next) => set(withNobodyAsked(draft, next))}
        />
      )}
      {bounds.length > 0 && <Lists app={app} bounds={bounds} draft={draft} set={set} />}
    </section>
  )
}

/** One list for one action, or for all actions that have the same field. */
interface Held {
  key: string
  bounds: readonly Bound[]
  /** It holds for all of them. */
  isShared: boolean
  /** Below the last one of many lists that could be one: all of them. */
  couldBe?: { key: string; bounds: readonly Bound[] }
}

/** `project of "Make a task": only these`. What needs a list, because nothing goes without one, stands there at once. */
function Lists({ app, bounds, draft, set }: { app: AppDescription; bounds: readonly Bound[]; draft: Draft; set(next: Draft): void }) {
  const { t, language } = useTexts()
  const sharing = useMemo(() => new Map(boundsOf(app, { actions: new Set(Object.keys(app.actions)), starts: null }).map((bound) => [keyOf(bound), sharedBy(app, bound)])), [app])
  const groups = Map.groupBy(bounds, (bound) => sharing.get(keyOf(bound)) ?? keyOf(bound))
  // whoever has given them different lists keeps one for each
  const [apart, setApart] = useState<ReadonlySet<string>>(() => new Set([...groups].filter(([, some]) => !isAlike(draft, some)).map(([key]) => key)))
  const all = [...groups].flatMap(([key, some]): Held[] => (sharing.get(keyOf(some[0]!)) === null || apart.has(key) ? some.map((bound, at) => ({ key: keyOf(bound), bounds: [bound], isShared: false, ...(some.length > 1 && at === some.length - 1 && { couldBe: { key, bounds: some } }) })) : [{ key, bounds: some, isShared: true }]))
  const isUrgent = ({ bounds: some }: Held): boolean => some.some((bound) => bound.isNeeded || listOf(draft, bound).length > 0)
  // what somebody writes does not move while they write
  const [first, setFirst] = useState(() => new Set(all.filter(isUrgent).map(({ key }) => key)))
  const isFirst = ({ key, bounds: some }: Held): boolean => first.has(key) || some.some(({ isNeeded }) => isNeeded)
  const place = useRef<HTMLDivElement>(null)
  const [goesTo, setGoesTo] = useState<string | null>(null)
  useEffect(() => {
    // the button that had the keyboard is gone
    if (goesTo !== null) place.current?.querySelector<HTMLElement>(`[data-list="${CSS.escape(goesTo)}"] textarea`)?.focus()
  }, [goesTo])
  const takeApart = ({ key, bounds: some }: Held): void => {
    if (first.has(key)) setFirst(new Set([...first, ...some.map(keyOf)]))
    setApart(new Set([...apart, key]))
    setGoesTo(keyOf(some[0]!))
  }
  const bringTogether = ({ key, bounds: some }: NonNullable<Held['couldBe']>): void => {
    if (some.some((bound) => first.has(keyOf(bound)))) setFirst(new Set([...first, key]))
    set(withListFor(draft, some, listOfAll(draft, some)))
    setApart(new Set([...apart].filter((one) => one !== key)))
    setGoesTo(key)
  }
  const field = (held: Held) => (
    <div key={held.key} data-list={held.key}>
      <ListOf bound={held.bounds[0]!} title={held.isShared ? null : held.bounds[0]!.title[language]} count={held.bounds.length} values={listOf(draft, held.bounds[0]!)} set={(values) => set(withListFor(draft, held.bounds, values))} />
      {held.isShared && held.bounds.length > 1 && (
        <Button className="mt-2" onClick={() => takeApart(held)}>
          {t('connect.app.only.apart', { field: held.bounds[0]!.field })}
        </Button>
      )}
      {held.couldBe && (
        <Button className="mt-2" onClick={() => bringTogether(held.couldBe!)}>
          {t('connect.app.only.together', { field: held.bounds[0]!.field, count: held.couldBe.bounds.length })}
        </Button>
      )}
    </div>
  )
  const later = all.filter((one) => !isFirst(one))
  return (
    <div ref={place} className="space-y-3">
      {all.filter(isFirst).map(field)}
      {later.length > 0 && (
        <details>
          <summary className="flex min-h-9 items-center text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('connect.app.only.more')}</summary>
          <div className="space-y-4 pt-2">{later.map(field)}</div>
        </details>
      )}
    </div>
  )
}
const keyOf = ({ id, field }: Bound): string => `${id}/${field}`

const ONLY = { values: 'connect.app.only', mail_domains: 'connect.app.only.domains', paths: 'connect.app.only.paths' } as const
const ONLY_IN_ALL = { values: 'connect.app.only.all', mail_domains: 'connect.app.only.domains.all', paths: 'connect.app.only.paths.all' } as const
/** `title`: null where the list holds for all `count` actions. */
function ListOf({ bound: { id, field, isNeeded, hasInside, of }, title, count, values, set }: { bound: Bound; title: string | null; count: number; values: readonly string[]; set(values: string[]): void }) {
  const { t } = useTexts()
  // an empty line at the end is the beginning of the next one
  const [text, setText] = useState(values.join('\n'))
  const shown = linesOf(text).join('\n') === values.join('\n') ? text : values.join('\n')
  const hint = t(isNeeded ? 'connect.app.only.needed' : 'connect.app.only.hint')
  return (
    <Field field={`only.${id}.${field}`} label={title === null ? t(ONLY_IN_ALL[of], { field, count }) : t(ONLY[of], { action: title, field })} hint={hasInside ? `${hint} ${t('connect.app.only.inside')}` : hint} error={null}>
      {(shared) => (
        <LongText
          given={shared}
          value={shown}
          set={(next) => {
            setText(next)
            set(linesOf(next))
          }}
          hasFile={false}
          isSecret={false}
        />
      )}
    </Field>
  )
}
