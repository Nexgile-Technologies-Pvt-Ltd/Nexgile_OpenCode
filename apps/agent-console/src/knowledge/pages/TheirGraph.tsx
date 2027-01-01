/**
 * What agents may see of a graph that is there already (KNW-4, docs/agents/knowledge-facts.md, "A graph that is there already"): the labels and relations that an administrator
 * opens, by the names that people know, with the properties that agents read. Nothing of it is ever changed.
 */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useId, useState } from 'react'
import { FormGrid, WHOLE_ROW } from '../../http-services/pages/Fields.tsx'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { KIND_LIMITS } from '../fact-kinds.ts'
import type { GraphNow, GraphTest, Reads, There } from '../graph.ts'
import { type Between, betweenChosen, type Label, seenText, withBetween, withKind, withLabel, withLink, withoutKind, withoutLink, wordsOfType } from '../graph-form.ts'

type Wrong = ReadonlyMap<string, ReactNode>
interface TheirGraphProps {
  /** Null: nothing is open. */
  reads: Reads | null
  /** Null: nobody has looked what is there. */
  there: There | null
  ours: GraphNow['kinds']
  /** With what our own labels begin. Null: none lie there. */
  prefix: string | null
  /** Null: nothing was tested that still stands here. */
  tested: GraphTest['read']
  wrong: Wrong
  set(place: string, reads: Reads | null): void
}
/** From so many on somebody looks for a name in place of reading all of them. */
const MANY = 8

export function TheirGraph({ reads, there, ours, prefix, tested, wrong, set }: TheirGraphProps) {
  const { t, language } = useTexts()
  const id = useId()
  const [words, setWords] = useState('')
  const kinds = Object.entries(reads?.kinds ?? {})
  const between = reads ? betweenChosen(reads, there) : []
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const wanted = lookedFor(words.trim())
  const labels = (there?.labels ?? []).filter(({ label }) => prefix === null || prefix === '' || !label.startsWith(prefix))
  const chosenAs = (label: string): string | undefined => kinds.find(([, one]) => one.label === label)?.[0]
  const choose = (label: Label, isOn: boolean): void => {
    const known = chosenAs(label.label)
    set('reads', isOn ? withLabel(reads, label, ours) : known === undefined || !reads ? reads : withoutKind(reads, known))
  }
  return (
    <>
      {there && (
        <section aria-labelledby={`${id}-labels`} className="space-y-2">
          <h4 id={`${id}-labels`} className="text-label font-semibold">
            {labels.length === 0 ? t('bases.graph.labels.none') : t('bases.graph.labels', { count: labels.length })}
          </h4>
          {labels.length > MANY && <input type="search" value={words} aria-label={t('bases.graph.labels.find')} placeholder={t('bases.graph.labels.find')} onChange={(event) => setWords(event.target.value)} className={FIELD} />}
          <ul className="max-h-72 divide-y divide-subtle overflow-y-auto rounded-lg border empty:hidden">
            {labels
              .filter(({ label }) => lookedFor(label).includes(wanted))
              .map((one) => (
                <li key={one.label} data-label={one.label} className="px-3 py-1.5">
                  <label className="flex min-h-8 cursor-pointer items-center gap-2 text-label pointer-coarse:min-h-11">
                    <input type="checkbox" className="size-4 shrink-0" checked={chosenAs(one.label) !== undefined} onChange={({ target }) => choose(one, target.checked)} />
                    <span className="min-w-0 font-medium wrap-anywhere">{visible(one.label)}</span>
                    <span className="text-secondary">{t('bases.graph.nodes', { count: one.nodes, number: number(one.nodes) })}</span>
                  </label>
                </li>
              ))}
          </ul>
          {!there.isWhole && <p className="text-label text-secondary">{t('bases.graph.labels.more')}</p>}
        </section>
      )}
      {kinds.length > 0 && reads && (
        <ul aria-label={t('bases.graph.open')} className="space-y-3">
          {kinds.map(([kind]) => (
            <OneKind key={kind} id={kind} reads={reads} label={there?.labels.find(({ label }) => label === reads.kinds[kind]!.label) ?? null} ours={ours} tested={tested} wrong={wrong} set={set} />
          ))}
        </ul>
      )}
      {between.length > 0 && reads && (
        <section aria-labelledby={`${id}-relations`} className="space-y-2">
          <h4 id={`${id}-relations`} className="text-label font-semibold">
            {t('bases.graph.between')}
          </h4>
          <ul className="space-y-3">
            {between.map((one) => (
              <OneRelation key={`${one.type}\n${one.from}\n${one.to}`} one={one} reads={reads} tested={tested} wrong={wrong} set={set} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

interface PartProps {
  reads: Reads
  tested: GraphTest['read']
  wrong: Wrong
  set(place: string, reads: Reads | null): void
}

/** One label: by which property it is called, what people say to it, and what agents read of it. */
function OneKind({ id, reads, label, ours, tested, wrong, set }: PartProps & { id: string; label: Label | null; ours: GraphNow['kinds'] }) {
  const texts = useTexts()
  const { t } = texts
  const kind = reads.kinds[id]!
  const at = `reads.kinds.${id}`
  const heading = useId()
  const change = (name: string, next: Partial<typeof kind>): void => set(`${at}.${name}`, withKind(reads, id, next))
  const properties = label?.properties ?? []
  const names = properties.filter(({ isName }) => isName).map(({ name }) => name)
  const seen = tested?.kinds.find((one) => one.id === id) ?? null
  const taken = new Set(Object.entries(reads.kinds).flatMap(([other, { same_as: same }]) => (other !== id && same ? [same] : [])))
  return (
    <li aria-labelledby={heading} data-kind={id} className="space-y-3 rounded-lg border border-subtle p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={heading} className="min-w-0 text-label font-semibold wrap-anywhere">
          {visible(kind.label)}
        </h4>
        <Button aria-label={t('bases.graph.close.named', { label: visible(kind.label) })} onClick={() => set('reads', withoutKind(reads, id))}>
          {t('bases.graph.close')}
        </Button>
      </div>
      <FormGrid>
        <Field field={`${at}.name`} label={t('bases.graph.kind.name')} hint={t('bases.graph.kind.name.hint')} error={wrong.get(`${at}.name`) ?? null}>
          {(given) =>
            names.length === 0 ? (
              <input {...given} value={kind.name} maxLength={200} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => change('name', { name: event.target.value })} />
            ) : (
              <select {...given} value={kind.name} onChange={(event) => change('name', { name: event.target.value, shows: (kind.shows ?? []).filter((one) => one !== event.target.value) })}>
                {kind.name === '' && <option value="">{t('bases.graph.kind.name.none')}</option>}
                {[...new Set([...(kind.name === '' ? [] : [kind.name]), ...names])].map((one) => (
                  <option key={one} value={one}>
                    {visible(one)}
                  </option>
                ))}
              </select>
            )
          }
        </Field>
        <Field field={`${at}.title`} label={t('bases.graph.kind.title')} hint={t('bases.graph.kind.title.hint')} error={wrong.get(`${at}.title`) ?? null}>
          {(given) => <input {...given} value={kind.title ?? ''} placeholder={kind.label.replaceAll('_', ' ')} maxLength={KIND_LIMITS.title} onChange={(event) => change('title', { title: event.target.value })} />}
        </Field>
        {ours.length > 0 && (
          <Field field={`${at}.same_as`} label={t('bases.graph.kind.same')} hint={t('bases.graph.kind.same.hint')} error={wrong.get(`${at}.same_as`) ?? null}>
            {(given) => (
              <select {...given} value={kind.same_as ?? ''} onChange={(event) => change('same_as', { same_as: event.target.value })}>
                <option value="">{t('bases.graph.kind.same.none')}</option>
                {ours
                  .filter((one) => !taken.has(one.id) || one.id === kind.same_as)
                  .map((one) => (
                    <option key={one.id} value={one.id}>
                      {visible(one.title)}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        )}
        <Field field={`${at}.about`} label={t('bases.facts.kind.about')} error={wrong.get(`${at}.about`) ?? null}>
          {(given) => <input {...given} value={kind.about ?? ''} maxLength={KIND_LIMITS.about} onChange={(event) => change('about', { about: event.target.value })} />}
        </Field>
        <div className={WHOLE_ROW}>
          <Shows at={at} all={[...new Set([...properties.map(({ name }) => name), ...(kind.shows ?? [])])].filter((name) => name !== kind.name)} chosen={kind.shows ?? []} error={wrong.get(`${at}.shows`) ?? null} set={(shows) => change('shows', { shows })} />
        </div>
      </FormGrid>
      {seen && (
        <div data-seen="" className="space-y-1 text-label">
          <p className="wrap-anywhere">{seenText(texts, seen)}</p>
          {seen.same && <p>{t('bases.graph.same', { known: seen.same.known, count: seen.same.asked })}</p>}
          {!seen.hasIndex && <p className="text-secondary">{t('bases.graph.noIndex', { label: visible(kind.label), name: visible(kind.name) })}</p>}
        </div>
      )}
    </li>
  )
}

function OneRelation({ one, reads, tested, wrong, set }: PartProps & { one: Between }) {
  const { t, language } = useTexts()
  const focusOn = useFocusAfterDrawing()
  const fields = useId()
  const nameOf = (kind: string): string => visible(reads.kinds[kind]?.label ?? kind)
  const id = one.id
  const link = id === null ? null : reads.links[id]!
  const at = `reads.links.${id}`
  const count = tested?.links.find((other) => other.id === id)?.relations ?? one.relations
  const change = (name: string, next: Partial<NonNullable<typeof link>>): void => set(`${at}.${name}`, withLink(reads, id!, next))
  return (
    <li data-relation={one.type} className="space-y-3 rounded-lg border border-subtle p-3">
      <Tick
        field={at}
        label={`${nameOf(one.from)} → ${visible(one.type)} → ${nameOf(one.to)}`}
        hint={count === null ? undefined : t('bases.graph.relations', { count, number: new Intl.NumberFormat(language).format(count) })}
        error={wrong.get(at) ?? null}
        isOn={link !== null}
        set={(isOn) => {
          set(at, isOn ? withBetween(reads, one) : withoutLink(reads, id!))
          if (isOn) focusOn(() => document.getElementById(fields)?.querySelector('input'))
        }}
      />
      {link && (
        <div id={fields} className="ps-6">
          <FormGrid>
            <Field field={`${at}.title`} label={t('bases.facts.link.words')} error={wrong.get(`${at}.title`) ?? null}>
              {(given) => <input {...given} value={link.title ?? ''} placeholder={wordsOfType(one.type)} maxLength={KIND_LIMITS.title} onChange={(event) => change('title', { title: event.target.value })} />}
            </Field>
            <Field field={`${at}.back`} label={t('bases.facts.link.back')} error={wrong.get(`${at}.back`) ?? null}>
              {(given) => <input {...given} value={link.back ?? ''} maxLength={KIND_LIMITS.title} onChange={(event) => change('back', { back: event.target.value })} />}
            </Field>
            {one.properties.length + (link.shows ?? []).length > 0 && (
              <div className={WHOLE_ROW}>
                <Shows at={at} all={[...new Set([...one.properties, ...(link.shows ?? [])])]} chosen={link.shows ?? []} error={wrong.get(`${at}.shows`) ?? null} set={(shows) => change('shows', { shows })} />
              </div>
            )}
          </FormGrid>
        </div>
      )}
    </li>
  )
}

/** Properties that agents and people see beside the name. Nothing is open until somebody has said so. */
function Shows({ at, all, chosen, error, set }: { at: string; all: readonly string[]; chosen: readonly string[]; error: ReactNode; set(chosen: string[]): void }) {
  const { t } = useTexts()
  if (all.length === 0) return null
  return (
    <Choices field={`${at}.shows`} label={t('bases.graph.shows')} hint={t('bases.graph.shows.hint')} error={error}>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {all.map((name) => (
          <label key={name} className="inline-flex min-h-8 max-w-full items-center gap-2 text-label pointer-coarse:min-h-11">
            <input type="checkbox" className="size-4 shrink-0" checked={chosen.includes(name)} onChange={({ target }) => set(target.checked ? [...chosen, name] : chosen.filter((one) => one !== name))} />
            <span className="min-w-0 wrap-anywhere">{visible(name)}</span>
          </label>
        ))}
      </div>
    </Choices>
  )
}
