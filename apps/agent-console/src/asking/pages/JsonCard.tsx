/** A file of JSON is looked at before anybody gives it away: which tables it holds, their first rows, and which of them an agent may be asked about. */
import { useRef, useState } from 'react'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { sizeOf } from '../../ui/size.ts'
import type { ListOfFile } from '../json.ts'
import { useAskedAgents } from '../use-agents.ts'
import type { GivenFile } from './AskHere.tsx'
import type { OfDatabase } from './AskPage.tsx'

/** As in Studio, and more than a message takes along in most areas. */
const MOST_BYTES = 20_000_000
const KINDS = /\.(?:json|jsonl|ndjson)$/i

type Problem = NonNullable<ListOfFile['problem']>
interface Read { file: File; text: string; lists: ListOfFile[] }

export function JsonCard({ area, database, onGive }: OfDatabase & { onGive(given: GivenFile): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const { voice } = useConsole()
  const { known, mine } = useAskedAgents(area, database.agents)
  const chooser = useRef<HTMLInputElement>(null)
  const [isReading, setReading] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [read, setRead] = useState<Read | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set())
  /** The code that reads it comes with the first file. */
  const code = useRef<typeof import('../json.ts') | null>(null)
  const isAsked = mine.some(({ takesFiles }) => takesFiles)

  const take = async (file: File): Promise<void> => {
    const name = visible(file.name)
    setRead(null)
    setRefused(null)
    if (!KINDS.test(file.name)) return setRefused(t('asking.json.kind', { name }))
    if (file.size === 0) return setRefused(t('asking.json.empty', { name }))
    if (file.size > MOST_BYTES) return setRefused(t('asking.json.tooLarge', { name, most: sizeOf(language, MOST_BYTES) }))
    setReading(true)
    try {
      const [reader, text] = await Promise.all([import('../json.ts'), file.text()])
      // the words that say it is being read are drawn before the work begins
      await new Promise((next) => setTimeout(next, 30))
      const found = reader.listsOf(text, file.name, new Intl.DateTimeFormat().resolvedOptions().timeZone)
      if ('problem' in found) return setRefused(problemWords(texts, found.problem))
      code.current = reader
      setRead({ file, text, lists: found.lists })
      setChosen(new Set(found.lists.flatMap(({ problem }, at) => (problem === null ? [at] : []))))
      voice.say(t('asking.json.said', { count: found.lists.length, name }))
    } catch {
      // it was moved meanwhile, or the code of the page did not come
      setRefused(t('asking.json.gone', { name }))
    } finally {
      setReading(false)
    }
  }
  const give = (): void => {
    if (!read) return
    const left = new Set(read.lists.flatMap(({ path }, at) => (chosen.has(at) || path === null ? [] : [path])))
    onGive({ file: left.size === 0 ? read.file : new File([code.current!.withoutLists(read.text, left)], read.file.name, { type: 'application/json' }) })
  }
  return (
    <section aria-label={t('asking.json')} data-json className={`${CARD} space-y-3`}>
      <h2 className="text-title">{t('asking.json')}</h2>
      <p className="text-label text-secondary">{t('asking.json.what')}</p>
      <div role="alert" className="empty:hidden">{refused !== null && <Notice kind="bad">{refused}</Notice>}</div>
      {isReading && <Waiting label={t('asking.json.reads')} />}
      {read && (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-subtle px-3 text-label">
              <Icon name="file" />
              <bdi className="min-w-0 wrap-anywhere">{visible(read.file.name)}</bdi>
            </span>
            {read.lists.map(({ path, name, rows, problem }, at) => (
              <label key={at} className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-fill-selected px-3 text-label has-[:checked]:bg-success-tint pointer-coarse:min-h-11">
                {/* without the list that the file is, nothing would be left of it */}
                <input type="checkbox" className="size-4 shrink-0" checked={chosen.has(at)} disabled={problem !== null || path === null} onChange={() => setChosen(code.current!.turned(read.lists, chosen, at))} />
                <span className="min-w-0 wrap-anywhere">{t('asking.json.table', { name: visible(name), count: rows, shown: new Intl.NumberFormat(language).format(rows) })}</span>
              </label>
            ))}
          </div>
          {read.lists.map((list, at) => (list.problem === null ? <FirstRows key={at} list={list} isOpen={at === 0} /> : <Notice key={at} kind="bad" title={visible(list.name)}>{problemWords(texts, list.problem)}</Notice>))}
        </>
      )}
      {read && known.data && !isAsked && <Notice>{t('asking.json.nobody')}</Notice>}
      <div className="flex flex-wrap gap-2">
        {read && isAsked && <Button look="main" disabled={chosen.size === 0} onClick={give}>{t('asking.json.ask')}</Button>}
        <Button disabled={isReading} onClick={() => chooser.current?.click()}>{t(read ? 'asking.json.other' : 'asking.json.choose')}</Button>
        <input
          ref={chooser} type="file" accept=".json,.jsonl,.ndjson,application/json" data-json-chooser tabIndex={-1} aria-hidden className="hidden"
          onChange={({ currentTarget }) => {
            const [file] = currentTarget.files ?? []
            if (file) void take(file)
            // the same file once more, after somebody has repaired it, is a choice too
            currentTarget.value = ''
          }}
        />
      </div>
    </section>
  )
}

/** Its first rows, as an agent reads them. */
function FirstRows({ list: { name, columns, first }, isOpen }: { list: ListOfFile; isOpen: boolean }) {
  const { t } = useTexts()
  const label = t('asking.json.first', { name: visible(name) })
  return (
    <details open={isOpen} className="text-label">
      <summary className="min-h-6 text-secondary pointer-coarse:min-h-11">{label}</summary>
      <div role="region" aria-label={label} tabIndex={0} className="mt-1 overflow-x-auto rounded-lg border border-subtle">
        <table className="w-full border-collapse text-start">
          <thead>
            <tr>{columns.map((column, at) => <th key={at} scope="col" className="border-0 px-3 py-1.5 text-start font-normal whitespace-nowrap text-secondary"><bdi>{visible(column)}</bdi></th>)}</tr>
          </thead>
          <tbody>
            {first.map((row, at) => (
              <tr key={at} className="border-t border-subtle">
                {row.map((cell, column) => <td key={column} className="max-w-64 truncate border-0 px-3 py-1.5"><bdi>{cell === null ? '' : visible(cell)}</bdi></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

/** Why it gives no table. The program has more reasons for other files, and JSON has only these. */
export function problemWords({ t, language }: Pick<Texts, 't' | 'language'>, problem: Problem): string {
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  switch (problem.code) {
    case 'broken_json': return t('asking.json.broken', { line: number(problem.line), column: number(problem.column) })
    case 'too_deep': return t('asking.json.deep', { line: number(problem.line), most: number(problem.most) })
    case 'too_many_rows': return t('asking.json.rows', { most: number(problem.most) })
    case 'too_many_columns': return t('asking.json.columns', { most: number(problem.most) })
    case 'no_list': return t('asking.json.noList')
    default: return t('asking.json.notRead' satisfies TextKey)
  }
}
