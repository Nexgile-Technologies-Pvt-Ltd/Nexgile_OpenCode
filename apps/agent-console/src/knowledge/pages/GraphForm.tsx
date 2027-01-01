/** What an administrator says about the Neo4j of the company: how the Runtime gets there, whether the facts lie there, and what agents may see of what is there. Only what a test found right is kept. */
import { type ReactNode, useId, useMemo, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { draftOf, settingsOf } from '../../http-services/form.ts'
import { Fields, FormGrid, OneField } from '../../http-services/pages/Fields.tsx'
import { type EditProps, type ToTry, useEdit, WhyNot } from '../../http-services/pages/use-edit.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { Said } from '../../ui/Voice.tsx'
import { type AboutGraph, aboutOf, type GraphNow, type GraphTest, type Keeps, type LookedAt, USUAL_PREFIX } from '../graph.ts'
import { beginning, formOfGraph, GRAPH_WORDS, missingIn, placeAsked, secondFor, testedAs, whyText, withAbout } from '../graph-form.ts'
import { TheirGraph } from './TheirGraph.tsx'

/** Longer than the Runtime waits for the database itself. */
const TAKES = { timeoutMs: 90_000 }

interface GraphFormProps extends Pick<EditProps, 'area' | 'settings' | 'proposals' | 'at' | 'refresh'> {
  me: string
  base: string
  data: GraphNow
  /** Somebody has come to let the facts lie there. */
  lies: boolean
}
type Result = { test: GraphTest } | { error: ApiError | Lost }

export function GraphForm({ area, me, base, data, lies, settings, proposals, at, refresh }: GraphFormProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { connection, now: held, title } = data
  const params = { area: area.id, base }
  const form = useMemo(() => formOfGraph(data), [data.fields])
  const start = useMemo(() => ({ name: connection, draft: beginning(lies) }), [connection, lies])
  const [asks, setAsks] = useState<'test' | 'look' | null>(null)
  const [found, setFound] = useState<{ of: string; is: Result } | null>(null)
  /** Those that somebody has looked at stay while they write something else about them. */
  const [seen, setSeen] = useState<{ of: string; is: LookedAt } | null>(null)
  const [notSeen, setNotSeen] = useState<{ of: string; error: ApiError | Lost } | null>(null)

  const sameAs = ({ settings, secret }: Pick<ToTry, 'settings' | 'secret'>): string => testedAs(settings, secret)
  const resultOf = (of: Pick<ToTry, 'settings' | 'secret'>): Result | null => (found?.of === sameAs(of) ? found.is : null)
  const isRight = (now: ToTry): boolean => {
    const is = resultOf(now)
    return is !== null && 'test' in is && is.test.ok
  }
  const holds = useMemo(() => (held ? testedAs(settingsOf(form, draftOf(form, held.settings, held.test)), null) : null), [form, held])
  const needsTest = (now: ToTry): boolean => holds === null || now.secret !== null || testedAs(now.settings, null) !== holds
  const said = (missing: ReturnType<typeof missingIn>): Map<string, ReactNode> => new Map([...missing].map(([place, words]) => [place, t(words)]))
  const edit = useEdit(
    { area, me: { id: me }, form, held, name: connection, settings, proposals, at, refresh, onSaved: () => {
        setFound(null)
        refresh()
      }, start },
    {
      kind: `graph ${base}`,
      words: GRAPH_WORDS,
      isTested: true,
      hasOnlyOwn: true,
      create: 'bases.graph.keep',
      asks: (draft) => ({ create: t(aboutOf(draft).keeps ? 'bases.graph.keep.facts' : 'bases.graph.keep.reads', { title }), save: t('bases.graph.keep.change', { title }) }),
      save: (_, { settings: written, secret, replaces, secretEndsAt, reason }) => client('knowledge_facts.save_graph', { params, body: { settings: written, secret, replaces, reason, ...(secretEndsAt !== undefined && { secretEndsAt }) } }, TAKES),
      lacks: (draft) => said(missingIn(draft)),
      looser: secondFor,
      heldBack: (now) => (needsTest(now) && !isRight(now) ? `${id}-test` : null),
      look: found !== null && 'test' in found.is && found.is.test.ok ? 'main' : 'usual',
    },
  )
  const { draft, change, wrong, toTry } = edit
  const about = aboutOf(draft)
  const set = (place: string, next: Partial<AboutGraph>): void => {
    edit.heal(place)
    // each of the two is enough
    edit.heal('keeps')
    edit.setDraft(withAbout(draft, next))
  }

  /** What the Runtime says about a field stands there, too. */
  const failed = (error: unknown): ApiError | Lost => {
    const failure = failureOf(error)
    if (!(failure instanceof Lost)) edit.sayAt(failure)
    return failure
  }
  const test = async (): Promise<void> => {
    const problems = new Map([...said(missingIn(draft)), ...edit.missing()])
    edit.show(problems)
    if (problems.size > 0) return
    const { settings: written, secret, replaces } = toTry
    const of = sameAs(toTry)
    setAsks('test')
    try {
      setFound({ of, is: { test: await client('knowledge_facts.test_graph', { params, body: { settings: written, secret, replaces } }, TAKES) } })
    } catch (error) {
      setFound({ of, is: { error: failed(error) } })
    } finally {
      setAsks(null)
    }
  }
  /** Which labels are there. What somebody has chosen, or not chosen yet, plays no part. */
  const look = async (): Promise<void> => {
    const problems = edit.missing()
    edit.show(problems)
    if (problems.size > 0) return
    const { settings: written, secret, replaces } = toTry
    const { reads: _, ...place } = written as Record<string, unknown>
    const of = placeAsked(written, secret)
    setAsks('look')
    try {
      const is = await client('knowledge_facts.look_at_graph', { params, body: { settings: place, secret, replaces } }, TAKES)
      setSeen({ of, is })
      setNotSeen(null)
    } catch (error) {
      setNotSeen({ of, error: failed(error) })
    } finally {
      setAsks(null)
    }
  }

  const result = resultOf(toTry)
  const tested = result !== null && 'test' in result ? result.test : null
  const isStale = found !== null && result === null
  const place = placeAsked(toTry.settings, toTry.secret)
  const there = seen?.of === place ? seen.is : null
  const trouble = (error: ApiError | Lost, unsure: 'bases.index.unsure' | 'bases.graph.look.unsure'): ReactNode =>
    error instanceof Lost ? <Notice kind="bad">{t(unsure)}</Notice> : <WhyNot form={form} words={GRAPH_WORDS} way={draft.way} failure={{ error, isHeard: true }} isOnlySecret={false} />
  const shared = { draft, change, wrong, words: GRAPH_WORDS }
  const isFirst = ({ name, isRequired }: (typeof form.fields)[number]): boolean => isRequired || name === 'port'
  const isBusy = asks !== null
  return (
    <div ref={edit.box} className="min-w-0 space-y-4">
      <Frame title={t('bases.graph.place', { title })}>
        <FormGrid>
          {form.fields.filter(isFirst).map((field) => (
            <OneField key={field.name} field={field} place="" isHalf {...shared} />
          ))}
          {edit.secret}
        </FormGrid>
        {edit.aboutSecret()}
        <Fields {...shared} place="" fields={form.fields.filter((field) => !isFirst(field))} more={t('connect.more.few')} />
      </Frame>
      <Frame title={t('bases.graph.lie')}>
        <Tick
          field="keeps"
          label={t('bases.graph.lie.tick')}
          hint={t('bases.graph.lie.hint')}
          error={wrong.get('keeps') ?? null}
          isOn={about.keeps !== null}
          set={(isOn) => set('keeps', { keeps: isOn ? { prefix: USUAL_PREFIX } : null })}
        />
        {about.keeps && (
          <>
            {/* said before anybody chooses it: no right of the Console holds over there */}
            <Notice data-everybody="">{t('bases.graph.everybody')}</Notice>
            <HowTheyAreCalled data={data} keeps={about.keeps} wrong={wrong} set={(place, keeps) => set(place, { keeps })} />
          </>
        )}
      </Frame>
      <Frame title={t('bases.graph.yours')}>
        <p className="max-w-prose text-label text-secondary">{t('bases.graph.yours.about')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={isBusy} onClick={() => void look()}>
            {t(there?.there ? 'bases.graph.look.again' : 'bases.graph.look')}
          </Button>
          <Said isResult when={asks === 'look' ? asks : seen} className="min-w-0 text-label empty:hidden">
            {asks === 'look' ? t('bases.graph.asks', { title }) : there?.there ? <span className="sr-only">{t('bases.graph.labels', { count: there.there.labels.length })}</span> : null}
          </Said>
        </div>
        <div role="alert" className="empty:hidden">
          {there && !there.ok && <DidNotWork code={there.code} message={there.message} />}
          {notSeen?.of === place && asks !== 'look' && trouble(notSeen.error, 'bases.graph.look.unsure')}
        </div>
        <TheirGraph reads={about.reads} there={there?.there ?? null} ours={data.kinds} prefix={about.keeps?.prefix ?? null} tested={tested?.read ?? null} wrong={wrong} set={(place, reads) => set(place, { reads })} />
      </Frame>
      <Frame title={t('bases.graph.test')}>
        <div className="flex flex-wrap items-center gap-3">
          <Button look={tested?.ok ? 'usual' : 'main'} disabled={isBusy} onClick={() => void test()}>
            {t('bases.graph.test.go')}
          </Button>
          {held === null && edit.save}
          <Said isResult when={asks === 'test' ? asks : found} className="min-w-0 text-label empty:hidden">
            {asks === 'test' ? (
              t('bases.graph.asks', { title })
            ) : tested?.ok ? (
              <span className="inline-flex items-baseline gap-2">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-success-solid" />
                <span>
                  {[tested.wrote && t('bases.graph.test.wrote', { ms: new Intl.NumberFormat(language).format(tested.wrote.ms) }), tested.read && t('bases.graph.test.read', { count: tested.read.kinds.length })].filter(Boolean).join(' ')}
                </span>
              </span>
            ) : null}
          </Said>
        </div>
        <p id={`${id}-test`} className="text-label text-secondary empty:hidden">
          {tested?.ok || asks === 'test' ? null : !needsTest(toTry) ? t('bases.graph.test.holds') : t(isStale ? 'bases.graph.test.stale' : 'bases.graph.test.about')}
        </p>
        <div role="alert" className="empty:hidden">
          {tested && !tested.ok && <DidNotWork code={tested.code} message={tested.message} />}
          {result && 'error' in result && trouble(result.error, 'bases.index.unsure')}
        </div>
      </Frame>
      {held !== null && edit.save}
    </div>
  )
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper p-4">
      <h3 id={id} className="text-title wrap-anywhere">
        {title}
      </h3>
      {children}
    </section>
  )
}

/** What the database says stands below the words of the page: only there somebody finds out what to repair. */
function DidNotWork({ code, message }: { code: string | null; message: string | null }) {
  const { t } = useTexts()
  return (
    <Notice kind="bad" title={t(whyText(code))}>
      {message !== null && (
        <p lang="en" className="wrap-anywhere">
          {visible(message)}
        </p>
      )}
    </Notice>
  )
}

/** With what our labels begin, and other names for them than those of the kinds. */
function HowTheyAreCalled({ data: { kinds, links }, keeps, wrong, set }: { data: GraphNow; keeps: Keeps; wrong: ReadonlyMap<string, ReactNode>; set(place: string, keeps: Keeps): void }) {
  const { t } = useTexts()
  const { prefix, names = {} } = keeps
  const rename = (which: 'kinds' | 'links', id: string, name: string): void => set(`keeps.names.${which}.${id}`, { ...keeps, names: { ...names, [which]: { ...names[which], [id]: name } } })
  const rows = [...kinds.map((one) => ({ ...one, which: 'kinds' as const })), ...links.map((one) => ({ ...one, which: 'links' as const }))]
  const hasOwn = Object.values(names).some((all) => Object.keys(all ?? {}).length > 0)
  return (
    <>
      <FormGrid>
        <Field field="keeps.prefix" label={t('bases.graph.prefix')} hint={t('bases.graph.prefix.hint')} error={wrong.get('keeps.prefix') ?? null}>
          {(given) => <input {...given} value={prefix} maxLength={20} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => set('keeps.prefix', { ...keeps, prefix: event.target.value })} />}
        </Field>
      </FormGrid>
      {rows.length > 0 && (
        <details open={hasOwn || undefined}>
          <summary className="flex min-h-9 items-center gap-1 text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('bases.graph.names')}</summary>
          <p className="mb-3 max-w-prose text-label text-secondary">{t('bases.graph.names.about')}</p>
          <FormGrid>
            {rows.map(({ id, title, usual, which }) => (
              <Field key={`${which} ${id}`} field={`keeps.names.${which}.${id}`} label={visible(title)} error={wrong.get(`keeps.names.${which}.${id}`) ?? null}>
                {(given) => <input {...given} value={names[which]?.[id] ?? ''} placeholder={usual} maxLength={200} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => rename(which, id, event.target.value)} />}
              </Field>
            ))}
          </FormGrid>
        </details>
      )}
    </>
  )
}
