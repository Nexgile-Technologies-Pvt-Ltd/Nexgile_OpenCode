/** Which kinds of things and links are read out of the documents of a base and asked about (KBS-9), and the sources whose facts nobody has to look at. */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { dateIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { bodyOfKinds, exampleKinds, isSameKinds, KIND_LIMITS, newKind, newLink, type WrittenKind, type WrittenKinds, type WrittenLink, writtenKinds, wrongKinds, type WrongKinds } from '../fact-kinds.ts'
import { type FactsView, kindName, linkWords } from '../facts.ts'
import { makerName } from '../words.ts'
import { type Act, useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { BackToFacts, useFacts } from './fact-parts.tsx'

/** What people and programs bring themselves, in place of the id of a source. */
const BY_HAND = 'hand'

export function FactKinds({ area, base }: OfBase) {
  const texts = useTexts()
  const { t, language } = texts
  const known = useFacts(area.id, base.id)
  const { data: view } = known
  const act = useAct(known)
  const id = useId()
  return (
    <section aria-labelledby={id} className="max-w-4xl">
      <BackToFacts area={area.id} base={base.id} />
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.facts.kinds')}
      </h2>
      <p className="mb-4 max-w-prose text-label text-secondary">{t('bases.facts.kinds.about')}</p>
      <KnownPart known={known} isSecond>
        {view && (view.may.set ? <Form area={area.id} base={base.id} view={view} act={act} /> : <AsWords view={view} />)}
        {view?.changed && <p className="mt-4 text-label text-secondary">{t('bases.facts.kinds.changed', { name: makerName(texts, view.changed.by), day: dateIn(language, Date.parse(view.changed.at), base.timeZone) })}</p>}
      </KnownPart>
    </section>
  )
}

function AsWords({ view }: { view: FactsView }) {
  const { t } = useTexts()
  if (view.kinds.length === 0) return <p className="text-label text-secondary">{t('bases.facts.kinds.none')}</p>
  return (
    <div className="space-y-4 text-label">
      <ul className="flex flex-wrap gap-2">
        {view.kinds.map((kind) => (
          <li key={kind.id} className="max-w-full rounded-2xl bg-fill-selected px-2.5 py-0.5 font-medium wrap-anywhere">
            {visible(kind.title)}
          </li>
        ))}
      </ul>
      <ul className="list-disc space-y-1 ps-5">
        {view.links.map((link) => (
          <li key={link.id} className="wrap-anywhere">
            {kindName(view, link.from)} {linkWords(view, link.id)} {kindName(view, link.to)}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Form({ area, base, view, act }: { area: string; base: string; view: FactsView; act: Act<FactsView> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const focusOn = useFocusAfterDrawing()
  const form = useRef<HTMLFormElement>(null)
  const now = writtenKinds(view)
  /** What this person has written, and with what they began. Null: nothing of their own. */
  const [own, setOwn] = useState<{ written: WrittenKinds; version: number } | null>(null)
  const [wrong, setWrong] = useState<WrongKinds>({})
  const [isSaved, setSaved] = useState(false)
  const written = own?.written ?? now
  const isDirty = own !== null && !isSameKinds(own.written, now)
  const isOther = isDirty && own.version !== view.kindsVersion
  const change = (next: Partial<WrittenKinds>): void => {
    setSaved(false)
    setOwn({ written: { ...written, ...next }, version: isDirty ? own.version : view.kindsVersion })
  }
  const kindRow = (key: string, next: Partial<WrittenKind>): void => change({ kinds: written.kinds.map((one) => (one.key === key ? { ...one, ...next } : one)) })
  const linkRow = (key: string, next: Partial<WrittenLink>): void => change({ links: written.links.map((one) => (one.key === key ? { ...one, ...next } : one)) })
  const fieldOf = (name: string): HTMLElement | null | undefined => form.current?.querySelector<HTMLElement>(`[data-field="${name}"]`)
  const save = (): void => {
    const found = wrongKinds(written)
    setWrong(found)
    const [first] = Object.keys(found)
    if (first !== undefined) return focusOn(() => fieldOf(first))
    if (!isDirty) return
    const sent = own
    void act.run(() => client('knowledge_facts.set_kinds', { params: { area, base }, body: bodyOfKinds(sent.written, sent.version) }), {
      isDone: (next) => isSameKinds(writtenKinds(next), sent.written), said: t('bases.facts.kinds.saved'),
      onDone() {
        setOwn(null)
        setSaved(true)
      },
    })
  }
  const isEmpty = written.kinds.length === 0 && written.links.length === 0
  return (
    <form
      ref={form}
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <Part title={t('bases.facts.kinds.things')}>
        {isEmpty && (
          <Notice>
            <p>{t('bases.facts.example.about')}</p>
            <Button
              className="mt-2"
              onClick={() => {
                const example = exampleKinds(t)
                change(example)
                focusOn(() => fieldOf(`${example.kinds[0]!.key}.title`))
              }}
            >
              {t('bases.facts.example')}
            </Button>
          </Notice>
        )}
        <ul className="space-y-3 empty:hidden">
          {written.kinds.map((kind, at) => (
            <li key={kind.key}>
              <div role="group" aria-label={visible(kind.title) || t('bases.facts.number', { number: at + 1 })} className="grid gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] sm:items-end">
                <Text name={`${kind.key}.title`} label={t('bases.facts.kind.name')} value={kind.title} most={KIND_LIMITS.title} wrong={wrong} onWrite={(title) => kindRow(kind.key, { title })} />
                <Text name={`${kind.key}.about`} label={t('bases.facts.kind.about')} value={kind.about} most={KIND_LIMITS.about} wrong={wrong} onWrite={(about) => kindRow(kind.key, { about })} />
                <Button
                  aria-label={t('bases.facts.remove.kind', { name: visible(kind.title) || t('bases.facts.number', { number: at + 1 }) })}
                  onClick={() => {
                    change({ kinds: written.kinds.filter((one) => one !== kind) })
                    focusOn(() => fieldOf('add-kind'))
                  }}
                >
                  {t('bases.facts.remove')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {written.kinds.length < KIND_LIMITS.kinds && (
          <Button
            data-field="add-kind"
            onClick={() => {
              const kind = newKind()
              change({ kinds: [...written.kinds, kind] })
              focusOn(() => fieldOf(`${kind.key}.title`))
            }}
          >
            {t('bases.facts.add.kind')}
          </Button>
        )}
      </Part>
      <Part title={t('bases.facts.kinds.links')} about={t('bases.facts.kinds.links.about')}>
        <ul className="space-y-3 empty:hidden">
          {written.links.map((link, at) => (
            <LinkRow key={link.key} link={link} at={at} kinds={written.kinds} wrong={wrong} facts={link.id === null ? 0 : (view.factsOfLinks[link.id] ?? 0)} onChange={(next) => linkRow(link.key, next)}
              onRemove={() => {
                change({ links: written.links.filter((one) => one !== link) })
                focusOn(() => fieldOf('add-link'))
              }}
            />
          ))}
        </ul>
        {written.kinds.length > 0 && written.links.length < KIND_LIMITS.links && (
          <Button
            data-field="add-link"
            onClick={() => {
              const link = newLink()
              change({ links: [...written.links, link] })
              focusOn(() => fieldOf(`${link.key}.from`))
            }}
          >
            {t('bases.facts.add.link')}
          </Button>
        )}
      </Part>
      <Part title={t('bases.facts.trusted')} about={t('bases.facts.trusted.about')}>
        <fieldset disabled={!view.may.trust} className="space-y-1">
          <legend className="sr-only">{t('bases.facts.trusted')}</legend>
          {[{ id: BY_HAND, title: t('bases.facts.byHand') }, ...view.sources].map(({ id, title }) => (
            <label key={id} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
              <input type="checkbox" className="size-4 shrink-0" checked={written.trusted.includes(id)} onChange={({ target }) => change({ trusted: target.checked ? [...written.trusted, id] : written.trusted.filter((one) => one !== id) })} />
              <span className="min-w-0 wrap-anywhere">{visible(title)}</span>
            </label>
          ))}
        </fieldset>
        {view.trustedBy && view.trusted.length > 0 && <p className="text-label text-secondary">{t('bases.facts.trusted.by', { name: makerName(texts, view.trustedBy) })}</p>}
      </Part>
      <div className="space-y-3">
        <div role="alert" className="empty:hidden">
          {isOther && (
            <Notice title={t('bases.facts.faster')}>
              <p>{t('bases.facts.faster.more')}</p>
            </Notice>
          )}
        </div>
        {act.trouble}
        <LeftOut now={now} written={written} facts={view.factsOfLinks} language={language} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" look="main" disabled={act.isBusy}>
            {t('bases.facts.save')}
          </Button>
          {isDirty && (
            <Button
              disabled={act.isBusy}
              onClick={() => {
                setOwn(null)
                setWrong({})
              }}
            >
              {t(isOther ? 'bases.how.takeNew' : 'bases.how.undo')}
            </Button>
          )}
          {isSaved && <p className="text-label font-medium">{t('bases.facts.kinds.saved')}</p>}
        </div>
      </div>
    </form>
  )
}

/** A link that is taken away takes its facts out of every answer, and somebody who does it has to know. */
function LeftOut({ now, written, facts, language }: { now: WrittenKinds; written: WrittenKinds; facts: FactsView['factsOfLinks']; language: string }) {
  const { t } = useTexts()
  const gone = now.links.filter(({ id }) => id !== null && (facts[id] ?? 0) > 0 && !written.links.some((one) => one.id === id))
  if (gone.length === 0) return null
  const count = gone.reduce((sum, { id }) => sum + facts[id!]!, 0)
  return <Notice>{t('bases.facts.leftOut', { count, number: new Intl.NumberFormat(language).format(count) })}</Notice>
}

function Part({ title, about, children }: { title: string; about?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div>
        <h3 id={id} className="font-semibold">
          {title}
        </h3>
        {about && <p className="max-w-prose text-label text-secondary">{about}</p>}
      </div>
      {children}
    </section>
  )
}

interface TextProps {
  name: string
  label: string
  value: string
  most: number
  wrong: WrongKinds
  onWrite(value: string): void
}
function Text({ name, label, value, most, wrong, onWrite }: TextProps) {
  const id = useId()
  return (
    <div className="min-w-0">
      <label className="block text-label">
        <span className="mb-1 block font-medium">{label}</span>
        <input data-field={name} value={value} maxLength={most} autoComplete="off" aria-invalid={wrong[name] !== undefined} aria-describedby={wrong[name] ? id : undefined} onChange={({ target }) => onWrite(target.value)} className={FIELD} />
      </label>
      <Wrong id={id} name={name} wrong={wrong} />
    </div>
  )
}
function Wrong({ id, name, wrong }: { id: string; name: string; wrong: WrongKinds }) {
  const { t } = useTexts()
  return (
    wrong[name] && (
      <p id={id} className="mt-1 text-label font-medium text-destructive">
        {t(wrong[name])}
      </p>
    )
  )
}
function Choice({ name, label, value, options, wrong = {}, onChoose }: { name: string; label: string; value: string; options: ReadonlyArray<readonly [value: string, text: string]>; wrong?: WrongKinds; onChoose(value: string): void }) {
  const id = useId()
  return (
    <div className="min-w-0">
      <label className="block text-label">
        <span className="mb-1 block font-medium">{label}</span>
        <select data-field={name} value={value} aria-invalid={wrong[name] !== undefined} aria-describedby={wrong[name] ? id : undefined} onChange={({ target }) => onChoose(target.value)} className={FIELD}>
          {options.map(([one, text]) => (
            <option key={one} value={one}>
              {text}
            </option>
          ))}
        </select>
      </label>
      <Wrong id={id} name={name} wrong={wrong} />
    </div>
  )
}

interface RowProps {
  link: WrittenLink
  at: number
  kinds: readonly WrittenKind[]
  wrong: WrongKinds
  /** So many facts say it. */
  facts: number
  onChange(next: Partial<WrittenLink>): void
  onRemove(): void
}
function LinkRow({ link, at, kinds, wrong, facts, onChange, onRemove }: RowProps) {
  const { t, language } = useTexts()
  const { key, from, to, title, back, one, about } = link
  const nameOf = (kind: string): string => visible(kinds.find((other) => other.key === kind)?.title ?? '') || '…'
  const options = [['', t('bases.facts.choose')], ...kinds.map((kind) => [kind.key, visible(kind.title) || '…'])] as Array<[string, string]>
  const sides = { from: nameOf(from), to: nameOf(to) }
  // as it was at first: it does not close under the hands of whoever takes a word out
  const [isOpen] = useState(back !== '' || one !== '' || about !== '')
  return (
    <li>
      <div role="group" aria-label={visible(title) || t('bases.facts.number', { number: at + 1 })} className="space-y-3 rounded-lg border bg-paper p-4">
        <div className="grid gap-x-3 gap-y-2 sm:grid-cols-3 sm:items-start">
          <Choice name={`${key}.from`} label={t('bases.facts.link.from')} value={kinds.some((kind) => kind.key === from) ? from : ''} options={options} wrong={wrong} onChoose={(next) => onChange({ from: next })} />
          <Text name={`${key}.title`} label={t('bases.facts.link.words')} value={title} most={KIND_LIMITS.title} wrong={wrong} onWrite={(next) => onChange({ title: next })} />
          <Choice name={`${key}.to`} label={t('bases.facts.link.to')} value={kinds.some((kind) => kind.key === to) ? to : ''} options={options} wrong={wrong} onChoose={(next) => onChange({ to: next })} />
        </div>
        <details open={isOpen}>
          <summary className="cursor-pointer text-label font-medium pointer-coarse:py-3">{t('bases.facts.link.more')}</summary>
          <div className="mt-2 grid gap-x-3 gap-y-2 sm:grid-cols-3 sm:items-start">
            <Text name={`${key}.back`} label={t('bases.facts.link.back')} value={back} most={KIND_LIMITS.title} wrong={wrong} onWrite={(next) => onChange({ back: next })} />
            <Choice
              name={`${key}.one`}
              label={t('bases.facts.link.one')}
              value={one}
              options={[['', t('bases.facts.link.one.many')], ['to', t('bases.facts.link.one.to', sides)], ['from', t('bases.facts.link.one.from', sides)], ['both', t('bases.facts.link.one.both')]]}
              onChoose={(next) => onChange({ one: next as WrittenLink['one'] })}
            />
            <Text name={`${key}.about`} label={t('bases.facts.kind.about')} value={about} most={KIND_LIMITS.about} wrong={wrong} onWrite={(next) => onChange({ about: next })} />
          </div>
        </details>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 text-label text-secondary wrap-anywhere">
            {sides.from} {visible(title) || '…'} {sides.to}
            {facts > 0 && ` · ${t('bases.facts.count.all', { count: facts, number: new Intl.NumberFormat(language).format(facts) })}`}
          </p>
          <Button aria-label={t('bases.facts.remove.link', { name: visible(title) || t('bases.facts.number', { number: at + 1 }) })} onClick={onRemove}>
            {t('bases.facts.remove')}
          </Button>
        </div>
      </div>
    </li>
  )
}
