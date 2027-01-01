/** A page of HTML and a file for a program as they are written (BLD-5), before somebody saves them or they leave: the page in a closed window, JSON as a tree, and each of them as text. */
import { readJson, readJsonLines } from '@nexgile/agent-spec/json-text'
import { type ReactNode, useMemo } from 'react'
import { addressOf, type Answer } from '../api/client.ts'
import { keyNamed } from '../i18n/index.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'
import { Waiting } from '../ui/Page.tsx'
import { Pill } from '../ui/Pill.tsx'
import { JsonTree } from './JsonTree.tsx'
import { EVERY_LONG_MS, MOST_WAITED_MS } from './waits.ts'

type TextOf = Answer<'files.text'>

export interface DataLookProps {
  area: string
  file: { id: string; name: string }
  /** As it stands in the file, and not as a page or a tree. */
  isText?: boolean
}

export function DataLook({ area, file, isText = false }: DataLookProps) {
  const { t } = useTexts()
  // what stands in a version does not change, and what did not fit is taken away by the next try
  const { data, error, isLost } = useAnswer('files.text', { params: { area, file: file.id } }, { every: EVERY_LONG_MS, timeoutMs: MOST_WAITED_MS })
  if (error && !data) return <p className="text-label text-secondary">{t('written.lines.lost')}</p>
  if (!data) return <Waiting isLost={isLost} />
  if (data.kind === 'html') return isText ? <WholeText file={file} data={data} /> : <ClosedPage area={area} file={file} page={data.page} />
  return isText ? <WholeText file={file} data={data} /> : <Data file={file} data={data} />
}

/** The Runtime sends the page without its programs, and says that nothing may be fetched. The frame has no origin, no script, no form and no way out of it. */
function ClosedPage({ area, file: { id, name }, page }: Pick<DataLookProps, 'area' | 'file'> & Pick<TextOf, 'page'>) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const { data } = useAnswer('files.get', { params: { area, file: id } }, { every: EVERY_LONG_MS })
  const out = (data?.written?.holds ?? []).flatMap(({ what, count }) => {
    const key = keyNamed(`written.out.${what}_other`) && (`written.out.${what}` as Parameters<typeof t>[0])
    return key && count > 0 ? [t(key, { count })] : []
  })
  const lacks = [page?.title === null && t('written.page.noTitle'), page?.language === null && t('written.page.noLanguage')].filter((one) => one !== false)
  return (
    <div className="space-y-2">
      <iframe
        sandbox=""
        src={address.base + addressOf('files.shown', { area, file: id })}
        title={t('written.closed.of', { name: visible(name) })}
        referrerPolicy="no-referrer"
        // the paper of a page is white, also where the Console is dark
        className="block h-[60vh] min-h-80 w-full rounded-lg border bg-white"
      />
      <div className="flex flex-wrap gap-2">
        {out.length > 0 && <Pill tone="info">{t('written.out', { what: new Intl.ListFormat(language, { type: 'unit' }).format(out) })}</Pill>}
        {lacks.length === 0 ? <Pill tone="good">{t('written.page.whole')}</Pill> : lacks.map((one) => <Pill key={one}>{one}</Pill>)}
      </div>
      <p className="text-label text-secondary">
        {t('written.closed.how')} {page !== null && page.outside > 0 && t('written.closed.outside', { count: page.outside })}
      </p>
    </div>
  )
}

function Data({ file, data }: { file: DataLookProps['file']; data: TextOf }) {
  const { t } = useTexts()
  const { kind, text, misfits } = data
  const read = useMemo(() => (kind === 'json' ? readJson(text) : kind === 'jsonl' ? readJsonLines(text) : null), [kind, text])
  // what no program can read, a person still can
  if (read === null) return <WholeText file={file} data={data} />
  const layout = kind === 'jsonl' ? 'written.layout.lines' : /\n./.test(text) ? 'written.layout.readable' : 'written.layout.compact'
  return (
    <div className="space-y-2">
      <JsonTree root={read.root} misfits={misfits ?? NONE} label={t('written.lines.of', { name: visible(file.name) })} />
      {!data.isWhole && <p className="text-label text-secondary">{t(misfits ? 'written.lines.cutDraft' : 'written.lines.cut')}</p>}
      {misfits ? <Misfits misfits={misfits} /> : <p className="text-label text-secondary">{t(layout)}</p>}
    </div>
  )
}
const NONE: never[] = []

/** What the Runtime found, in its words: `articles[2].total must be an amount.` */
export function Misfits({ misfits }: { misfits: NonNullable<TextOf['misfits']> }) {
  const { t } = useTexts()
  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1 text-label">
      <Pill tone="bad">{t('written.unfit', { count: misfits.length })}</Pill>
      <ul className="min-w-0 flex-1 basis-60 space-y-1">
        {misfits.map(({ place, message }, at) => (
          <li key={at} lang="en" className="wrap-anywhere">
            {place !== '' && <><bdi className="font-mono">{visible(place)}</bdi>: </>}
            {visible(message)}
          </li>
        ))}
      </ul>
    </div>
  )
}

function WholeText({ file, data: { kind, text, isWhole, misfits } }: { file: DataLookProps['file']; data: TextOf }): ReactNode {
  const { t } = useTexts()
  if (text === '') return <p className="text-label text-secondary">{t(kind === 'jsonl' ? 'written.lines.noEntry' : 'written.lines.empty')}</p>
  return (
    <div className="space-y-2 text-label">
      {/* it scrolls in its own place, so the keyboard has to reach it */}
      <div role="region" tabIndex={0} aria-label={t('written.lines.of', { name: visible(file.name) })} className="max-h-[75vh] overflow-y-auto rounded-lg border border-subtle bg-paper p-3">
        <pre dir="ltr" className="font-mono wrap-anywhere whitespace-pre-wrap">
          {visible(text)}
        </pre>
      </div>
      {!isWhole && <p className="text-secondary">{t(misfits ? 'written.lines.cutDraft' : 'written.lines.cut')}</p>}
      {misfits && <Misfits misfits={misfits} />}
    </div>
  )
}
