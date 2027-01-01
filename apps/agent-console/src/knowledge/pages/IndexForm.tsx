/**
 * The form for the index of one store: where it is, how the Runtime signs in, and which of its fields is which. A test asks the store with what stands here,
 * and matches the fields where nobody has done it yet. Only what a test found right is kept, and the Runtime tests it once more by itself.
 */
import { type ReactNode, useId, useMemo, useRef, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { type Draft, draftOf, fieldsOfWay, settingsOf } from '../../http-services/form.ts'
import { Fields, FormGrid, OneField } from '../../http-services/pages/Fields.tsx'
import { type EditProps, type ToTry, useEdit, WhyNot } from '../../http-services/pages/use-edit.tsx'
import { hintIn, labelIn } from '../../http-services/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { type AboutIndex, aboutOf, beginning, type Found, formOfStore, type IndexTest, isOnlyProposed, missingIn, placeAsked, resultText, secondFor, testedAs, type There, toKeep, toTest, useText, waysOfStore, whyText, withAbout, withField, withFound, wordsOf } from '../index-form.ts'
import type { IndexNow, Store, Use } from '../index-names.ts'
import { AskAsPerson, FieldTable, OpenToAll, TextsThere, WhoMaySee } from './FieldTable.tsx'
import { ModelOfVectors } from './ModelOfVectors.tsx'
import { IndexesThere, SeenIndex } from './SeenIndex.tsx'

/** Longer than the Runtime waits for the store itself. */
const TAKES = { timeoutMs: 90_000 }

interface IndexFormProps extends Pick<EditProps, 'area' | 'settings' | 'proposals' | 'at' | 'refresh'> {
  me: string
  base: string
  data: IndexNow
  store: Store
  /** With what the form begins: an index that is there already, or a new one. */
  use: Use
  setUse(use: Use): void
  /** Puts what each store does beside the form while somebody decides. `choose`: what they press there. Null: one is connected. */
  compares: ((form: ReactNode, use: Use, choose: ((use: Use) => void) | null) => ReactNode) | null
}
type Result = { test: IndexTest } | { error: ApiError | Lost }
const isAnswer = <T extends object>(found: T | string | null): found is T => typeof found === 'object' && found !== null

export function IndexForm(props: IndexFormProps) {
  const { t } = useTexts()
  const { data, store, compares } = props
  const hasDocuments = data.whyNot === 'has_documents'
  // nobody would find them any more, and a graph takes none
  if (hasDocuments && data.now === null && !store.writes) {
    const itself = (
      <Frame title={store.title}>
        <Notice>{t('bases.index.writesNot', { store: visible(store.title) })}</Notice>
      </Frame>
    )
    return compares?.(itself, 'write', null) ?? itself
  }
  return <TheForm {...props} hasDocuments={hasDocuments} />
}

const Frame = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-labelledby="store" className="space-y-4 rounded-lg border bg-paper p-4">
    <h2 id="store" className="text-title wrap-anywhere">
      {visible(title)}
    </h2>
    {children}
  </section>
)

function TheForm({ area, me, base, data, store, settings, proposals, at, refresh, use, setUse, compares, hasDocuments }: IndexFormProps & { hasDocuments: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const { connection, now: held, entra, models } = data
  const params = { area: area.id, base }
  const form = useMemo(() => formOfStore(store, entra), [store, entra])
  const words = useMemo(() => wordsOf(store.store), [store])
  const first = useRef(use)
  const start = useMemo(() => ({ name: connection, draft: beginning(form, hasDocuments || (first.current === 'write' && store.writes) ? 'write' : 'read', store.signsAs) }), [connection, form, hasDocuments, store])
  const [found, setFound] = useState<{ of: string; is: Result } | 'asks' | 'listed' | null>(null)
  /** Those that the store has said it has, at the place that somebody asked about. */
  const [listed, setListed] = useState<{ of: string; is: There } | null>(null)
  /** What the index says about itself stays known while somebody writes something else. */
  const [fields, setFields] = useState<Found['fields']>([])

  const sameAs = ({ settings, secret }: Pick<ToTry, 'settings' | 'secret'>): string => testedAs(settings, secret)
  const resultOf = (of: Pick<ToTry, 'settings' | 'secret'>): Result | null => (isAnswer(found) && found.of === sameAs(of) ? found.is : null)
  const isRight = (now: ToTry): boolean => {
    const is = resultOf(now)
    return is !== null && 'test' in is && is.test.ok
  }
  const holds = useMemo(() => (held ? testedAs(settingsOf(form, draftOf(form, held.settings, held.test)), null) : null), [form, held])
  /** Why everybody may see all of it can be written anew, and nobody asks the store for that. */
  const needsTest = (now: ToTry): boolean => holds === null || now.secret !== null || testedAs(now.settings, null) !== holds
  const said = (missing: ReturnType<typeof missingIn>): Map<string, ReactNode> => new Map([...missing].map(([place, words]) => [place, t(words)]))
  const edit = useEdit(
    { area, me: { id: me }, form, held, name: connection, settings, proposals, at, refresh, onSaved: () => {
        setFound(null)
        refresh()
      }, start },
    {
      kind: `index ${base} ${store.store} ${hasDocuments ? 'write' : ''}`,
      words,
      isTested: true,
      hasOnlyOwn: true,
      create: 'bases.index.keep',
      asks: (draft) => ({ create: t(aboutOf(draft).use === 'write' ? 'bases.index.keep.own' : 'bases.index.keep.title', { store: visible(store.title) }), save: t('bases.index.keep.change') }),
      save: (_, { settings: written, secret, replaces, secretEndsAt, test: isForTests, reason }) => client('knowledge_bases.save_index', { params, body: { settings: toKeep(written), secret, replaces, test: isForTests, reason, ...(secretEndsAt !== undefined && { secretEndsAt }) } }, TAKES),
      lacks: (draft) => said(missingIn(draft, 'keep', store)),
      looser: secondFor,
      heldBack: (now) => (needsTest(now) && !isRight(now) ? `${id}-test` : null),
      look: isAnswer(found) && 'test' in found.is && found.is.test.ok ? 'main' : 'usual',
    },
  )
  const { draft, change, wrong, toTry } = edit
  const about = aboutOf(draft)
  const set = (place: string, next: Partial<AboutIndex>): void => {
    edit.heal(place)
    edit.setDraft(withAbout(draft, next))
  }
  const chooseUse = (use: Use): void => {
    set('use', { use })
    setUse(use)
  }
  const focusOn = useFocusAfterDrawing()
  /** Whoever has decided beside the form goes on in it. */
  const goOn = (use: Use): void => {
    chooseUse(use)
    focusOn(() => edit.box.current?.querySelector<HTMLElement>('input:checked') ?? edit.box.current?.querySelector<HTMLElement>('input, select'))
  }
  const newest = useRef(draft)
  newest.current = draft

  /** What the last test has matched by itself, for which index. */
  const proposed = useRef<AboutIndex | null>(null)
  const forOther = (at: Draft, index: string, openReason: string | null = null): Draft => {
    const next = withAbout(at, { index, fields: {}, rights: null, everybody: '', openReason })
    edit.setDraft(next)
    newest.current = next
    return next
  }

  /** `chosen`: as the form stands, or with the index that somebody has just chosen. */
  const test = async (chosen: Draft = draft): Promise<void> => {
    // what was matched for another index, and nobody has touched since, is matched anew. That everybody may see it has a person said
    const { index: typed, openReason } = aboutOf(chosen)
    const at = isOnlyProposed(aboutOf(chosen), proposed.current) ? forOther(chosen, typed, openReason) : chosen
    const problems = new Map([...said(missingIn(at, 'test', store)), ...edit.missing()])
    edit.show(problems)
    if (problems.size > 0) return
    const { secret, replaces } = toTry
    const written = at === draft ? toTry.settings : settingsOf(form, at)
    const of = sameAs({ settings: written, secret })
    setFound('asks')
    try {
      const is = await client('knowledge_bases.test_index', { params, body: { settings: toTest(written), secret, replaces } }, TAKES)
      if (is.found) setFields(is.found.fields.map((one) => ({ ...one, kind: is.found!.matched.find(({ field }) => field === one.name)?.kind ?? one.kind })))
      // what the Runtime has matched stands in the form then, and is what it has tested. Whoever has written something else meanwhile keeps that
      const isStill = testedAs(settingsOf(form, newest.current), secret) === of
      const next = isStill ? withFound(newest.current, is) : newest.current
      if (next !== newest.current) {
        edit.setDraft(next)
        proposed.current = aboutOf(next)
      }
      setFound({ of: isStill ? testedAs(settingsOf(form, next), secret) : of, is: { test: is } })
    } catch (error) {
      const failure = failureOf(error)
      if (!(failure instanceof Lost)) edit.sayAt(failure)
      setFound({ of, is: { error: failure } })
    }
  }
  const choose = async (index: string): Promise<void> => {
    edit.heal('index')
    // what somebody has matched belongs to another index
    await test(index === about.index ? draft : forOther(draft, index))
  }
  /** Which indexes are there: nothing in them is read. */
  const list = async (): Promise<void> => {
    const problems = edit.missing()
    edit.show(problems)
    if (problems.size > 0) return
    const { settings: written, secret, replaces } = toTry
    const of = sameAs(toTry)
    setFound('asks')
    try {
      const is = await client('knowledge_bases.list_indexes', { params, body: { settings: toTest(written), secret, replaces } }, TAKES)
      setListed(is.ok ? { of: placeAsked(written, secret), is } : null)
      setFound(is.ok ? 'listed' : { of, is: { test: { ok: false, code: is.code, message: is.message, found: null, wrote: null, tooMuch: null } } })
    } catch (error) {
      const failure = failureOf(error)
      if (!(failure instanceof Lost)) edit.sayAt(failure)
      setFound({ of, is: { error: failure } })
    }
  }

  const result = resultOf(toTry)
  const tested = result !== null && 'test' in result ? result.test : null
  const isStale = isAnswer(found) && result === null
  const there = listed !== null && about.use === 'read' && listed.of === placeAsked(toTry.settings, toTry.secret) ? listed.is : null
  // whoever does not know the name yet looks which ones are there first
  const isLook = store.lists && about.use === 'read' && about.index.trim() === ''
  const shared = { draft, change, wrong, words }
  const isFirst = ({ name, isRequired }: (typeof form.fields)[number]): boolean => isRequired || ['port', 'database'].includes(name)
  const way = words.way(draft.way)
  const ways = waysOfStore(form)
  const itself = (
    <div ref={edit.box} className="max-w-4xl min-w-0 space-y-4">
      <Frame title={store.title}>
        {held === null && !hasDocuments && store.writes && (
          <Segments label={t('bases.index.use')} field="use" options={[{ id: 'read', name: t('bases.index.use.read') }, { id: 'write', name: t('bases.index.use.write') }]} chosen={about.use} onChoose={chooseUse} describedBy={`${id}-use`} />
        )}
        <p id={`${id}-use`} className="max-w-prose text-label text-secondary">
          {t(useText(about.use, { isFiles: store.texts === 'must', hasDocuments: hasDocuments && held === null }), { count: data.documents, store: visible(store.title) })}
        </p>
        {store.isOnlyMadeUp && <p className="max-w-prose text-label text-secondary">{t('bases.index.madeUp')}</p>}
        <FormGrid>
          {form.fields.filter(isFirst).map((field) => (
            <OneField key={field.name} field={field} place="" isHalf {...shared} />
          ))}
          <Field field="way" label={t('connect.signIn')} error={wrong.get('way') ?? null}>
            {(given) => (
              <select {...given} value={draft.way} onChange={(event) => edit.chooseWay(event.target.value)}>
                {ways.map((one) => (
                  <option key={one} value={one}>
                    {labelIn(t, words.way(one), one)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </FormGrid>
        {way.hint && <p className="max-w-prose text-label text-secondary">{hintIn(t, way)}</p>}
        <Fields key={draft.way} {...shared} fields={fieldsOfWay(form, draft.way)} place={draft.way} beside={edit.secret} more={t('connect.more.few')} />
        {edit.aboutSecret()}
        {about.use === 'write' && store.texts !== null && <TextsThere about={about} store={store} wrong={wrong} set={(textsReason) => set('texts', { textsReason })} />}
        {about.use === 'read' && (
          <FormGrid>
            <Field field="index" label={labelIn(t, words.field('index'), 'index')} error={wrong.get('index') ?? null}>
              {(given) => <input {...given} value={about.index} maxLength={512} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => set('index', { index: event.target.value })} />}
            </Field>
            {/* one that takes the whole question needs no vector of it, unless somebody has chosen a field with vectors */}
            {(!store.byQuestion || about.model !== null || about.fields.vector !== undefined) && <ModelOfVectors models={models} model={about.model} size={tested?.found?.model?.size ?? null} wrong={wrong} set={(place, model) => set(place, { model })} />}
          </FormGrid>
        )}
        <Fields {...shared} place="" fields={form.fields.filter((field) => !isFirst(field))} more={t('connect.more.few')} />
        <Tick field="test" label={t('bases.index.forTests')} hint={t('bases.index.forTests.hint')} error={wrong.get('test') ?? null} isOn={draft.test} set={(isOn) => (edit.heal('test'), edit.setDraft({ ...draft, test: isOn }))} />
        {there && <IndexesThere there={there} chosen={about.index.trim()} isBusy={found === 'asks'} choose={(index) => void choose(index)} />}
        {tested?.found && <SeenIndex index={about.index.trim()} found={tested.found} />}
        {store.asPerson && about.use === 'read' && (about.asPerson || tested?.code === 'personal' || tested?.found?.isPersonal) && <AskAsPerson about={about} title={store.title} wrong={wrong} set={set} />}
        {about.use === 'read' && (Object.keys(about.fields).length > 0 || fields.length > 0 || tested !== null) && (
          <>
            <FieldTable
              about={about}
              fields={fields}
              found={tested?.found ?? null}
              wrong={wrong}
              choose={(ours, field) => {
                edit.heal(`fields.${ours}`)
                if (ours === 'rights') edit.heal('open_to_all')
                edit.setDraft(withField(draft, ours, field))
              }}
            />
            {about.fields.rights !== undefined && <WhoMaySee about={about} readers={tested?.found?.readers ?? null} wrong={wrong} set={set} />}
          </>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button look={tested?.ok ? 'usual' : 'main'} disabled={found === 'asks'} onClick={() => void (isLook ? list() : test())}>
            {t(isLook ? 'bases.index.look' : 'bases.index.test')}
          </Button>
          {held === null && edit.save}
          <Said isResult when={found} className="min-w-0 text-label empty:hidden">
            {found === 'asks' ? (
              t('bases.index.asks', { store: visible(store.title) })
            ) : tested?.ok ? (
              <span className="inline-flex items-baseline gap-2">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-success-solid" />
                <span>{resultText(texts, tested)}</span>
              </span>
            ) : found === 'listed' && there ? (
              // whoever sees the page has them in front of them
              <span className="sr-only">{there.there.length === 0 ? t('bases.index.there.none') : t('bases.index.there', { count: there.there.length })}</span>
            ) : null}
          </Said>
        </div>
        <p id={`${id}-test`} className="text-label text-secondary empty:hidden">
          {tested?.ok || found === 'asks' ? null : !needsTest(toTry) ? t('bases.index.test.holds') : t(isStale ? 'bases.index.stale' : isLook ? 'bases.index.look.about' : 'bases.index.test.about')}
        </p>
        {tested?.ok && (tested.tooMuch ?? []).length > 0 && (
          <Notice title={t('bases.index.tooMuch')} data-too-much="">
            <p className="mt-1 max-w-prose">{t('bases.index.tooMuch.more')}</p>
            <ul lang="en" className="mt-2 list-disc ps-5 font-mono text-label wrap-anywhere">
              {tested.tooMuch!.map((one) => (
                <li key={one}>{visible(one)}</li>
              ))}
            </ul>
          </Notice>
        )}
        <div role="alert" className="empty:hidden">
          {tested && !tested.ok && (
            <Notice kind="bad" title={t(whyText(tested.code))}>
              {tested.message !== null && (
                <p lang="en" className="wrap-anywhere">
                  {visible(tested.message)}
                </p>
              )}
            </Notice>
          )}
          {result && 'error' in result && (result.error instanceof Lost ? <Notice kind="bad">{t('bases.index.unsure')}</Notice> : <WhyNot form={form} words={words} way={draft.way} failure={{ error: result.error, isHeard: true }} isOnlySecret={false} />)}
        </div>
      </Frame>
      {about.use === 'read' && !about.asPerson && <OpenToAll about={about} wrong={wrong} isAsked={about.fields.rights === undefined && (Object.keys(about.fields).length > 0 || tested !== null)} set={(openReason) => set('open_to_all', { openReason })} />}
      {held !== null && edit.save}
    </div>
  )
  return compares?.(itself, about.use, hasDocuments ? null : goOn) ?? itself
}
