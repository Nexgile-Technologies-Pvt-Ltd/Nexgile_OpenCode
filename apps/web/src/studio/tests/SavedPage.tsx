/**
 * A test set that was saved as a file is taken in again (EVA-6): choose it, look at what it would change, keep it. Nothing is stored before the last step. The page packs the file itself, so that a set of
 * 10,000 cases goes over a slow line. Into a set, or as a new one.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { packed } from '@nexgile/agent-spec/make-tests'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_TEST_SETS_LIMITS, STUDIO_TESTS_LIMITS, type StudioSavedLooked, type StudioTests, type StudioTestSet } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { useSession } from '../../shell/session'
import { FOCUS, SaidHere } from '../changes/parts'
import { contentOf } from '../content-of'
import type { StudioClient } from '../home-store'
import { usePress, type TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { useNameInTitle } from '../project/title'
import { FIELD, LABEL, NotLooked, Refused, Section, SUMMARY } from './parts'
import { testsProblem } from './problems'
import { replacedKind } from './runs/Replaced'

interface SavedPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  heading: RefObject<HTMLHeadingElement>
  tests: StudioTests
  /** Null: the file becomes a new set. */
  set: StudioTestSet | null
  /** The file that somebody chose on the page for settled cases, and that is one of these. */
  first: File | null
  onShown(): void
  onKept(setId: string, words: string, focus: TakeFocus): void
}
const L = STUDIO_TEST_SETS_LIMITS

export function SavedPage({ client, params, heading, tests, set, first, onShown, onKept }: SavedPageProps) {
  const { t } = useTranslation()
  const id = useId()
  const { session } = useSession()
  const name = set ? t('studio.tests.saved.into', { title: set.title }) : t('studio.tests.saved.new')
  useNameInTitle(name)
  const input = useRef<HTMLInputElement>(null)
  const answer = useRef<HTMLHeadingElement>(null)
  const [file, setFile] = useState<{ name: string; bytes: number; content: string } | null>(null)
  const [looked, setLooked] = useState<StudioSavedLooked | null>(null)
  const [title, setTitle] = useState('')
  const [owner, setOwner] = useState(() => tests.owners.find((one) => one.id === session?.user.id)?.id ?? '')
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState<'file' | 'keep' | null>(null)
  const [error, setError] = useState<unknown>(null)
  /** What is wrong with the file before it is sent anywhere. */
  const [refused, setRefused] = useState<string | null>(null)
  const turn = useRef(0)
  const press = usePress(testsProblem)
  const once = useOnce()
  const answered = useRef<TakeFocus | null>(null)
  useEffect(() => {
    answered.current?.(answer.current)
    answered.current = null
  }, [looked])

  async function look(chosen: { name: string; bytes: number; content: string }) {
    const mine = ++turn.current
    const { focus } = press()
    setBusy('file')
    setError(null)
    try {
      const next = await client.call('studio.tests.lookSaved', { params, body: { content: chosen.content, ...(set && { setId: set.id }) } })
      if (mine !== turn.current) return
      answered.current = focus
      setLooked(next)
    } catch (caught) {
      if (mine !== turn.current) return
      setError(caught)
      setLooked(null)
    }
    setBusy(null)
  }
  async function choose(chosen: File) {
    const mine = ++turn.current
    setFile(null)
    setLooked(null)
    setError(null)
    setBusy(null)
    const problem = chosen.size === 0 ? 'studio.tests.file.empty' : chosen.size > L.fileBytes ? 'studio.tests.file.tooLarge' : null
    setRefused(problem && t(problem, { name: chosen.name, max: formatBytes(L.fileBytes) }))
    if (problem) return
    setBusy('file')
    try {
      const small = await packed(new Uint8Array(await chosen.arrayBuffer()))
      if (small.length > L.packedBytes) {
        if (mine === turn.current) {
          setRefused(t('studio.tests.refused.fileSize'))
          setBusy(null)
        }
        return
      }
      const next = { name: chosen.name, bytes: chosen.size, content: await contentOf(new Blob([small as Uint8Array<ArrayBuffer>])) }
      // a small file that was chosen after a large one is read before it
      if (mine !== turn.current) return
      setFile(next)
      if (title === '') setTitle(startOf(chosen.name.replace(/\.[^.]*$/, ''), STUDIO_TESTS_LIMITS.title))
      await look(next)
    } catch {
      if (mine !== turn.current) return
      setBusy(null)
      setRefused(t('studio.tests.file.unreadable', { name: chosen.name }))
    }
  }
  useEffect(() => {
    onShown()
    if (first) void choose(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, [])

  const noTitle = isTouched && title.trim() === ''
  const noOwner = isTouched && owner === ''
  async function keep() {
    setTouched(true)
    if (!file || !looked?.seen || busy || (!set && (title.trim() === '' || owner === ''))) return
    const now = press()
    const body = { content: file.content, seen: looked.seen, ...(set ? { setId: set.id } : { title: title.trim(), ownerId: owner }) }
    setBusy('keep')
    setError(null)
    try {
      const kept = await once([looked.seen, set?.id ?? [title, owner]], (idempotencyKey) => client.call('studio.tests.keepSaved', { params, body }, { idempotencyKey }))
      onKept(kept.setId, t('studio.tests.saved.kept', { added: formatNumber(kept.added), changed: formatNumber(kept.changed) }), now.focus)
    } catch (caught) {
      setBusy(null)
      now.failed(caught)
      // the set or the project was changed meanwhile: what the page shows is not what would come
      if (reasonOf(caught) === 'other_cases') await look(file)
      setError(caught)
    }
  }
  return (
    <>
      <header>
        <h2 ref={heading} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{name}</h2>
        <p className="text-secondary">{t(set ? 'studio.tests.saved.aboutInto' : 'studio.tests.saved.aboutNew')}</p>
      </header>
      <Section title={t('studio.tests.file.choose')} name="saved-file">
        <p className="text-secondary">{t('studio.tests.saved.forms', { max: formatBytes(L.fileBytes) })}</p>
        <input
          ref={input} type="file" accept=".csv,.tsv,.txt,.jsonl,.ndjson,.json,text/csv,application/json" className="hidden" aria-hidden="true" tabIndex={-1} data-saved-file=""
          onChange={(event) => {
            const chosen = event.target.files?.[0]
            // the same file again, after it was changed
            event.target.value = ''
            if (chosen) void choose(chosen)
          }}
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton onClick={() => input.current?.click()} disabled={busy === 'keep'} data-choose-file="">{t(file ? 'studio.tests.file.another' : 'studio.tests.file.pick')}</SecondaryButton>
          {file && <p dir="auto" className="min-w-0 wrap-anywhere">{t('studio.tests.file.name', { name: file.name, size: formatBytes(file.bytes) })}</p>}
        </div>
        {refused && <Notice>{refused}</Notice>}
        <SaidHere>{busy === 'file' && <p className="text-secondary">{t('studio.tests.file.reading')}</p>}</SaidHere>
        {!looked && <NotLooked error={error} onRetry={() => { if (file) void look(file) }} />}
      </Section>
      {looked && (
        <Section title={t('studio.tests.saved.changes')} name="saved-changes" heading={answer}>
          <WhatComes looked={looked} isNew={set === null} />
          {looked.seen !== null && (
            <form noValidate onSubmit={(event) => { event.preventDefault(); void keep() }} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3" data-keep-saved="">
              {!set && (
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <TextField id={`${id}-title`} label={t('studio.tests.form.title')} error={noTitle ? t('studio.tests.form.noTitle') : null} value={title} maxLength={STUDIO_TESTS_LIMITS.title} autoComplete="off" disabled={busy !== null} onChange={(event) => setTitle(event.target.value)} data-saved-title="" />
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <label htmlFor={`${id}-owner`} className={LABEL}>{t('studio.tests.form.owner')}</label>
                    <select id={`${id}-owner`} value={owner} disabled={busy !== null} onChange={(event) => setOwner(event.target.value)} aria-invalid={noOwner || undefined} aria-describedby={`${id}-owner-hint`} className={`${FIELD} h-9 w-full`} data-saved-owner="">
                      <option value="">{t('studio.tests.value.choose')}</option>
                      {tests.owners.map((one) => <option key={one.id} value={one.id}>{one.name ?? t('studio.tests.somebody')}</option>)}
                    </select>
                    <p id={`${id}-owner-hint`} className={`text-label-sm ${noOwner ? 'text-destructive' : 'text-secondary'}`}>{t('studio.tests.form.ownerHint')}</p>
                  </div>
                </div>
              )}
              <Refused error={error} />
              <PrimaryButton type="submit" disabled={busy !== null} className="w-fit" data-keep="">{t(busy === 'keep' ? 'studio.tests.file.keeping' : set ? 'studio.tests.saved.keep' : 'studio.tests.saved.make')}</PrimaryButton>
            </form>
          )}
        </Section>
      )}
    </>
  )
}

/** What the file would do, before anything is stored. */
function WhatComes({ looked, isNew }: { looked: StudioSavedLooked; isNew: boolean }) {
  const { t } = useTranslation()
  const say = (key: string, count: number): string => t(`studio.tests.saved.${key}`, { count, number: formatNumber(count) })
  const { file, added, changed, same, missing, doubles, otherwise, marksLeft } = looked
  const lines = ([['added', added], ['changed', changed], ['same', isNew ? 0 : same], ['missing', missing], ['doubles', doubles], ['otherwise', otherwise], ['marksLeft', marksLeft]] as const).filter(([, count]) => count > 0)
  return (
    <>
      <p data-saved-cases={file.cases}>{say('cases', file.cases)}</p>
      {lines.length > 0 && <ul className="flex list-disc flex-col gap-1 ps-5" data-saved-counts="">{lines.map(([key, count]) => <li key={key} data-saved-count={key}>{say(key, count)}</li>)}</ul>}
      {looked.seen === null && <p className="font-medium" data-nothing-changes="">{t(file.cases === 0 ? 'studio.tests.saved.noCase' : looked.allProblems > 0 ? 'studio.tests.saved.nothingUsed' : 'studio.tests.saved.nothing')}</p>}
      <Some all={looked.allProblems} shown={looked.problems.length} title={say('problems', looked.allProblems)} name="problems" isOpen>
        {looked.problems.map(({ place, column, message }, index) => <li key={index} dir="auto" className="wrap-anywhere">{t(column === null ? 'studio.tests.saved.line' : 'studio.tests.saved.lineColumn', { line: formatNumber(place), column })} {written(message)}</li>)}
      </Some>
      <Some all={looked.allPersonal} shown={looked.personal.length} title={say('personal', looked.allPersonal)} name="personal" isOpen>
        {looked.personal.map(({ place, column, kind }, index) => <li key={index} dir="auto" className="wrap-anywhere">{t('studio.tests.saved.lineColumn', { line: formatNumber(place), column })} {replacedKind(t, kind)}</li>)}
      </Some>
      <Some all={looked.allOnlyShown} shown={looked.onlyShown.length} title={say('onlyShown', looked.allOnlyShown)} name="only-shown">
        {looked.onlyShown.map(({ place, column }, index) => <li key={index} dir="auto" className="wrap-anywhere">{t('studio.tests.saved.lineColumn', { line: formatNumber(place), column })}</li>)}
      </Some>
      {changed > 0 && <Changes of={looked} />}
    </>
  )
}

function Some({ all, shown, title, name, isOpen = false, children }: { all: number; shown: number; title: string; name: string; isOpen?: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  if (all === 0) return null
  return (
    <details open={(isOpen && all <= 10) || undefined} data-saved-list={name}>
      <summary className={SUMMARY}>{title}</summary>
      <ul className="mt-2 flex list-disc flex-col gap-1 ps-5 text-label-sm">{children}{all > shown && <li>{t('studio.tests.saved.more', { count: all - shown, number: formatNumber(all - shown) })}</li>}</ul>
    </details>
  )
}

/** Cells that say something else than the set does now. */
function Changes({ of: { first, changed } }: { of: StudioSavedLooked }) {
  const { t } = useTranslation()
  const rows = first.filter(({ isNew }) => !isNew).flatMap(({ place, id, cells }) => cells.map((cell) => ({ place, id, ...cell })))
  return (
    <div role="region" aria-label={t('studio.tests.saved.cells')} tabIndex={0} className={`max-h-96 max-w-full overflow-auto rounded-md border border-border ${FOCUS}`}>
      <table className="min-w-full border-collapse text-label-sm" data-saved-cells={changed}>
        <thead>
          <tr>{(['line', 'column', 'was', 'now'] as const).map((column) => <th key={column} scope="col" className="sticky top-0 whitespace-nowrap border-b border-border bg-raised px-2 py-1 text-start font-medium">{t(`studio.tests.saved.cell.${column}`)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(({ place, id, column, was, now }) => (
            <tr key={`${id}.${column}`} className="border-b border-border align-top last:border-0">
              <th scope="row" className="px-2 py-1 tabular-nums text-start font-normal">{formatNumber(place)}</th><th scope="row" dir="auto" className="px-2 py-1 wrap-anywhere text-start font-normal">{column}</th>
              {[was, now].map((cell, at) => <td key={at} dir="auto" className="min-w-32 whitespace-pre-line px-2 py-1 wrap-anywhere">{cell === '' ? <span className="text-secondary">{t('studio.tests.value.empty')}</span> : written(cell)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
