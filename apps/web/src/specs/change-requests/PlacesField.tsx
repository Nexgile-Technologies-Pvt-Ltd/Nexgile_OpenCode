/**
 * **What it changes** of a change request (SCP-3): the requirements and documents the person names, each with how it
 * changes, and suggestions that already wait in a document. One search finds both; a document offers three ways on:
 * something new in it, the document as a whole, or the suggestions that wait there.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChangeKind, ChangePlaceList, OpenPointDocument } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import { FIELD, Labelled, SELECT } from '../demands/parts'
import { shownText } from '../editor/shown-text'
import { useOneAction } from '../hooks/useOneAction'
import type { Choices } from '../sources/choices'
import { shortened } from '../sources/model'
import { ChoiceList, useChoices } from '../sources/SourceTarget'
import { anchorName, CHANGE_KEYS, changeProblem, documentTitle, withPlace, withSuggestions, type FormPlace, type FormSuggestion } from './model'
import { ChangeKindBadge, type ChangesClient } from './parts'

export type Documents = ReadonlyMap<string, OpenPointDocument>

interface FoundPlaces extends Choices {
  found: ChangePlaceList
}

const documentOf = (r: ChangePlaceList['requirements'][number]): OpenPointDocument => ({ id: r.documentId, kind: r.documentKind, name: r.documentName, title: r.title, specSlug: r.specSlug, specTitle: r.specSlug === null ? null : r.title })

export interface PlacesFieldProps {
  client: ChangesClient
  orgId: string
  projectId: string
  places: readonly FormPlace[]
  suggestions: readonly FormSuggestion[]
  /** The documents that places and suggestions are in. */
  documents: Documents
  fault: string | null
  busy: boolean
  onChange(next: { places?: FormPlace[]; suggestions?: FormSuggestion[] }, more?: readonly OpenPointDocument[]): void
}

export function PlacesField({ client, orgId, projectId, places, suggestions, documents, fault, busy, onChange }: PlacesFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const [query, setQuery] = useState('')
  /** The document a person goes on with. */
  const [open, setOpen] = useState<{ document: OpenPointDocument; suggestions: number } | null>(null)
  const [said, setSaid] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const section = useRef<HTMLElement>(null)
  const take = useOneAction(changeProblem)

  const load = useMemo(
    () => async (q: string): Promise<FoundPlaces> => {
      const found = await client.call('specs.changeRequests.places', { params: { orgId, projectId }, query: q.trim() ? { q: q.trim().slice(0, 200) } : {} })
      return {
        found,
        more: found.isMore,
        items: [
          ...found.requirements.map((r) => ({ id: `place:${r.documentId}:${r.anchor}`, text: shortened(r.text, 200) || r.anchor, note: `${documentTitle(documentOf(r), t)}, ${anchorName(r.anchor, r.text, t)}` })),
          ...found.documents.map((d) => ({ id: `document:${d.document.id}`, text: documentTitle(d.document, t), note: d.suggestions > 0 ? t('specs.changes.places.waiting', { count: d.suggestions }) : t('specs.changes.places.document') })),
        ],
      }
    },
    [client, orgId, projectId, t],
  )
  const choices = useChoices(load, query)

  const add = (place: FormPlace, document: OpenPointDocument) => {
    onChange({ places: withPlace(places, place) }, [document])
    setSaid(t('specs.changes.places.added', { name: `${documentTitle(document, t)}${place.anchor === null ? '' : `, ${anchorName(place.anchor, place.text, t)}`}` }))
  }
  const choose = (choice: string) => {
    const found = choices.answer?.found
    const requirement = found?.requirements.find((r) => choice === `place:${r.documentId}:${r.anchor}`)
    if (requirement) return add({ documentId: requirement.documentId, anchor: requirement.anchor, change: 'changed', words: null, text: requirement.text }, documentOf(requirement))
    const document = found?.documents.find((d) => choice === `document:${d.document.id}`)
    if (document) setOpen(document)
  }
  const close = () => {
    setOpen(null)
    heading.current?.focus()
  }
  const goOn = (place: Pick<FormPlace, 'change' | 'words'>) => {
    add({ documentId: open!.document.id, anchor: null, text: null, ...place }, open!.document)
    close()
    // Something new needs its words next: the row that was added last has the field for them.
    if (place.change === 'added') requestAnimationFrame(() => [...(section.current?.querySelectorAll<HTMLElement>('[data-place-words]') ?? [])].at(-1)?.focus())
  }
  const takeWaiting = () =>
    void take.run(async () => {
      const { document } = open!
      const { items } = await client.call('specs.suggestions.list', { params: { orgId, documentId: document.id }, query: { status: 'pending', limit: 200 } })
      const next = withSuggestions(suggestions, items.map((s) => ({ id: s.id, documentId: document.id, before: shortened(s.beforeText, 200), after: shortened(s.afterText, 200) })))
      onChange({ suggestions: next }, [document])
      setSaid(t('specs.changes.places.taken', { count: next.length - suggestions.length }))
      close()
    })
  const nameOf = (p: Pick<FormPlace, 'documentId' | 'anchor' | 'text'>) => {
    const document = documents.get(p.documentId)
    const title = document ? documentTitle(document, t) : t('specs.changes.places.gone')
    return p.anchor === null ? title : `${title}, ${anchorName(p.anchor, p.text, t)}`
  }
  const removed = (name: string) => {
    setSaid(t('specs.changes.places.removed', { name }))
    heading.current?.focus()
  }
  const change = (index: number, next: Partial<FormPlace>) => onChange({ places: places.map((p, i) => (i === index ? { ...p, ...next } : p)) })

  return (
    <section ref={section} className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-title`} data-change-places={places.length} data-change-suggestions={suggestions.length}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-label font-semibold outline-none" data-change-field="places">{t('specs.changes.form.places')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.changes.places.hint')}</p>
      </div>
      {fault && <p role="alert" className="text-label-sm text-destructive" data-change-fault="places">{fault}</p>}
      <p role="status" className="sr-only">{said}</p>
      {places.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {places.map((p, i) => {
            const name = nameOf(p)
            return (
              <li key={`${p.documentId}:${p.anchor}:${p.change === 'added' ? i : ''}`} className="flex min-w-0 flex-col gap-2 p-3 text-label-sm" data-change-place={p.anchor ?? ''} data-change={p.change}>
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <span className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                    <span className="font-medium" dir="auto">{name}</span>
                    {p.anchor !== null && !p.anchor.startsWith('#') && p.text && <span className="text-foreground/70" dir="auto">{shortened(p.text, 200)}</span>}
                    {p.anchor === null && p.change !== 'added' && <span className="text-foreground/70">{t('specs.changes.places.whole')}</span>}
                  </span>
                  <SecondaryButton
                    className="h-8 shrink-0 px-2 text-label-sm"
                    disabled={busy}
                    aria-label={t('specs.changes.places.removeOf', { name })}
                    onClick={() => {
                      onChange({ places: places.filter((_, at) => at !== i) })
                      removed(name)
                    }}
                    data-place-remove=""
                  >
                    {t('common.remove')}
                  </SecondaryButton>
                </div>
                <div className="flex min-w-0 flex-wrap items-end gap-2">
                  {p.change === 'added' ? (
                    <ChangeKindBadge change="added" />
                  ) : (
                    <Labelled id={`${id}-change-${i}`} label={t('specs.changes.places.change')} className="basis-36">
                      <select id={`${id}-change-${i}`} value={p.change} disabled={busy} aria-label={t('specs.changes.places.changeOf', { name })} onChange={(e) => change(i, { change: e.target.value as ChangeKind })} className={SELECT} data-place-change="">
                        <option value="changed">{t(CHANGE_KEYS.changed)}</option>
                        <option value="removed">{t(CHANGE_KEYS.removed)}</option>
                      </select>
                    </Labelled>
                  )}
                  {p.change !== 'removed' && (
                    <Labelled id={`${id}-words-${i}`} label={t(p.change === 'added' ? 'specs.changes.places.new' : 'specs.changes.places.words')} className="flex-1 basis-60">
                      <input id={`${id}-words-${i}`} type="text" dir="auto" value={p.words ?? ''} disabled={busy} aria-invalid={fault && p.change === 'added' && !p.words?.trim() ? true : undefined} onChange={(e) => change(i, { words: e.target.value })} className={FIELD} data-place-words="" />
                    </Labelled>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {suggestions.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <h4 className="text-label-sm font-medium">{t('specs.changes.places.suggestions')}</h4>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
            {suggestions.map((s) => {
              const document = documents.get(s.documentId)
              const words = shownText(s.after || s.before, t) || t('specs.suggestions.panel.noText')
              return (
                <li key={s.id} className="flex min-w-0 items-start justify-between gap-2 p-3 text-label-sm" data-change-suggestion={s.id}>
                  <span className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                    <span className="text-foreground/70" dir="auto">{document ? documentTitle(document, t) : t('specs.changes.places.gone')}</span>
                    <SuggestionWords before={s.before} after={s.after} />
                  </span>
                  <SecondaryButton
                    className="h-8 shrink-0 px-2 text-label-sm"
                    disabled={busy}
                    aria-label={t('specs.changes.places.removeOf', { name: shortened(words, 60) })}
                    onClick={() => {
                      onChange({ suggestions: suggestions.filter((x) => x.id !== s.id) })
                      removed(shortened(words, 60))
                    }}
                    data-suggestion-remove=""
                  >
                    {t('common.remove')}
                  </SecondaryButton>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {open ? (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" role="group" aria-labelledby={`${id}-open`} data-place-document={open.document.id}>
          <p id={`${id}-open`} className="min-w-0 text-label-sm font-medium wrap-anywhere" dir="auto">{t('specs.changes.places.about', { name: documentTitle(open.document, t) })}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <SecondaryButton autoFocus disabled={busy} onClick={() => goOn({ change: 'added', words: '' })} data-place-add="new">{t('specs.changes.places.addNew')}</SecondaryButton>
            <SecondaryButton disabled={busy} onClick={() => goOn({ change: 'changed', words: null })} data-place-add="whole">{t('specs.changes.places.addWhole')}</SecondaryButton>
            {open.suggestions > 0 && <SecondaryButton disabled={busy || take.busy} aria-busy={take.busy} onClick={takeWaiting} data-place-add="suggestions">{t('specs.changes.places.addWaiting', { count: open.suggestions })}</SecondaryButton>}
            <SecondaryButton disabled={busy} onClick={close}>{t('specs.project.cancel')}</SecondaryButton>
          </div>
          <SpecsProblemNotice problem={take.problem} />
        </div>
      ) : (
        <ChoiceList name="place" searchLabel={t('specs.changes.places.search')} listLabel={t('specs.changes.places.list')} query={query} state={choices.state} empty={t('specs.changes.places.nothing')} fault={null} onQuery={setQuery} onChoose={choose} onRetry={choices.retry} />
      )}
    </section>
  )
}

/** What a suggestion takes away and puts in. */
export function SuggestionWords({ before, after }: { before: string; after: string }) {
  const { t } = useTranslation()
  if (!before && !after) return <span>{t('specs.suggestions.panel.noText')}</span>
  return (
    <span className="min-w-0 wrap-anywhere" dir="auto">
      {before && <><span className="sr-only">{t('specs.suggestions.panel.before')} </span><del className="text-foreground/70">{shownText(before, t)}</del> </>}
      {after && <><span className="sr-only">{t('specs.suggestions.panel.after')} </span><ins className="underline decoration-2 underline-offset-2">{shownText(after, t)}</ins></>}
    </span>
  )
}
