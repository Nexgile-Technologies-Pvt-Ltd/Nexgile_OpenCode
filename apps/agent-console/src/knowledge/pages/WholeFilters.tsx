/** Which facts the picture and the table of the whole graph show (KNW-5). Each filter is a button that says what it does now, and takes hold as soon as somebody chooses something. */
import { type ReactNode, useEffect, useId, useState } from 'react'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Check } from '../../ui/Check.tsx'
import { FIELD } from '../../ui/field.ts'
import { Menu } from '../../ui/Menu.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { dayOf } from '../../ui/time.ts'
import { kindName } from '../facts.ts'
import { CONFIRMED, DAYS, daysAgo, daysOf, type Filter, SURE } from '../whole/asked.ts'
import { CONFIRMED_WORDS, filterTexts, inPercent, relationName } from '../whole/filter-words.ts'
import { PickThing } from './PickThing.tsx'
import type { OfWhole } from './WholeFacts.tsx'

/** So many documents are in the list at once. Whoever looks for another one writes more of its name. */
const DOCUMENTS = 20
const REST_MS = 250

export function WholeFilters(of: OfWhole) {
  const { area, base, view, asked, query, isAll, go, showAll } = of
  const texts = useTexts()
  const { t } = texts
  const { filter } = asked
  const today = dayOf(useNow(60_000), base.timeZone)
  const words = filterTexts(texts, view, filter, today)
  const set = (change: Partial<Filter>): void => go({ filter: { ...filter, ...change } })
  const toggled = (all: readonly string[], one: string, isOn: boolean): string[] => (isOn ? [...all, one] : all.filter((other) => other !== one))
  return (
    <div role="group" aria-label={t('bases.whole.filters')} className="flex flex-wrap items-start gap-2">
      <Menu label={words.kind} hasArrow className={LIST}>
        {() => (
          <>
            {view.kinds.map(({ id }) => (
              <Check key={id} label={kindName(view, id)} isOn={filter.kinds.includes(id)} set={(isOn) => set({ kinds: toggled(filter.kinds, id, isOn) })} />
            ))}
          </>
        )}
      </Menu>
      <Menu label={words.link} hasArrow className={LIST}>
        {() => (
          <>
            {view.links.map((link) => (
              <Check key={link.id} label={relationName(view, link)} isOn={filter.links.includes(link.id)} set={(isOn) => set({ links: toggled(filter.links, link.id, isOn) })} />
            ))}
          </>
        )}
      </Menu>
      <Menu label={words.document} hasArrow className={LIST}>
        {(close) => <Documents area={area.id} base={base.id} chosen={filter.document} onChoose={(document) => (set({ document }), close())} />}
      </Menu>
      <Menu label={words.time} hasArrow className={LIST}>
        {() => (
          <>
            <Radios label={t('bases.whole.filter.time')} chosen={daysOf(filter, today) ?? (filter.since === null && filter.until === null ? 0 : null)} onChoose={(days) => set({ since: days === 0 ? null : daysAgo(today, days), until: null })} options={[0, ...DAYS].map((days) => ({ id: days, name: days === 0 ? t('bases.whole.filter.time.any') : t('bases.whole.filter.time.days', { count: days }) }))} />
            <Day label={t('bases.whole.filter.time.from')} value={filter.since} most={filter.until ?? today} onWrite={(since) => set({ since })} />
            <Day label={t('bases.whole.filter.time.to')} value={filter.until} least={filter.since} most={today} onWrite={(until) => set({ until })} />
            <Aside>{t('bases.whole.filter.time.about')}</Aside>
          </>
        )}
      </Menu>
      <Menu label={words.sure} hasArrow className={LIST}>
        {() => (
          <>
            <Radios label={t('bases.whole.filter.sure')} chosen={filter.sure ?? 0} onChoose={(sure) => set({ sure: sure === 0 ? null : sure })} options={[...new Set([0, ...SURE, filter.sure ?? 0])].sort((a, b) => a - b).map((sure) => ({ id: sure, name: sure === 0 ? t('bases.whole.filter.sure.any') : t('bases.whole.filter.sure.over', { percent: inPercent(texts.language, sure) }) }))} />
            <Aside>{t('bases.whole.filter.sure.about')}</Aside>
          </>
        )}
      </Menu>
      <Menu label={words.confirmed} hasArrow className={LIST}>
        {() => <Radios label={t('bases.whole.filter.confirmed')} chosen={filter.confirmed} onChoose={(confirmed) => set({ confirmed })} options={CONFIRMED.map((id) => ({ id, name: t(CONFIRMED_WORDS[id]) }))} />}
      </Menu>
      {asked.view === 'whole' && (
        <Menu label={t('bases.whole.find')} hasArrow className="w-72">
          {(close) => <PickThing area={area.id} base={base.id} view={view} query={query} label={t('bases.facts.find')} onPick={({ id }) => (go({ thing: id }), close())} />}
        </Menu>
      )}
      {!isAll && (
        <Button className="border-transparent! underline underline-offset-2" onClick={showAll}>
          {t('bases.whole.filter.none')}
        </Button>
      )}
    </div>
  )
}
const LIST = 'max-h-80 overflow-y-auto sm:start-0! sm:end-auto! w-72'
const Aside = ({ children }: { children: ReactNode }) => <p className="border-t border-subtle pt-2 text-label text-secondary">{children}</p>

function Radios<T extends string | number>({ label, options, chosen, onChoose }: { label: string; options: ReadonlyArray<{ id: T; name: string }>; chosen: T | null; onChoose(id: T): void }) {
  const name = useId()
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label}</legend>
      {options.map(({ id, name: words }) => (
        <label key={id} className="flex min-h-7 items-start gap-2 text-label pointer-coarse:min-h-11">
          <input type="radio" name={name} checked={chosen === id} onChange={() => onChoose(id)} className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{words}</span>
        </label>
      ))}
    </fieldset>
  )
}

function Day({ label, value, least, most, onWrite }: { label: string; value: string | null; least?: string | null; most?: string | null; onWrite(day: string | null): void }) {
  return (
    <label className="block text-label">
      <span className="mb-1 block text-secondary">{label}</span>
      <input type="date" value={value ?? ''} min={least ?? undefined} max={most ?? undefined} onChange={({ target }) => (target.value === '' || target.validity.valid) && onWrite(target.value === '' ? null : target.value)} className={FIELD} />
    </label>
  )
}

function Documents({ area, base, chosen, onChoose }: { area: string; base: string; chosen: string | null; onChoose(document: string | null): void }) {
  const { t } = useTexts()
  const id = useId()
  const [written, setWritten] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(written.trim()), REST_MS)
    return () => clearTimeout(timer)
  }, [written])
  const known = useAnswer('knowledge_bases.documents', { params: { area, base }, query: { limit: DOCUMENTS, ...(search !== '' && { search }) } }, { every: 120_000 })
  const { data } = known
  return (
    <>
      <label htmlFor={id} className="text-label text-secondary">
        {t('bases.whole.filter.document.find')}
      </label>
      <input id={id} type="search" value={written} maxLength={200} onChange={({ target }) => setWritten(target.value)} className={FIELD} />
      {!data && (known.error ? <Failed {...known} /> : <Waiting label={t('shell.loading')} isLost={known.isLost} />)}
      {chosen !== null && (
        <Button className="justify-start border-transparent!" onClick={() => onChoose(null)}>
          {t('bases.whole.filter.document.all')}
        </Button>
      )}
      {data?.documents.length === 0 && <p className="text-label text-secondary">{t('bases.whole.filter.document.none')}</p>}
      {data?.documents.map(({ name, title }) => (
        <Button key={name} aria-pressed={name === chosen} className="justify-start border-transparent! text-start aria-pressed:bg-fill-selected!" onClick={() => onChoose(name)}>
          <bdi className="min-w-0 wrap-anywhere">{visible(title)}</bdi>
        </Button>
      ))}
      {data && data.next !== null && <p className="text-label text-secondary">{t('bases.whole.filter.document.more')}</p>}
    </>
  )
}
