/** What is in the files that go out with a request: what the check of the content found there, and what stands on none of their pages. Few requests have any, so it is loaded with the first. */
import { replacedText } from '../../runs/replaced.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

export interface InFilesProps {
  files: Approval['inFiles']
}

export function InFiles({ files }: InFilesProps) {
  const { t } = useTexts()
  return (
    <>
      {files.map((file) => (
        <InFile key={file.id} file={file} />
      ))}
      {files.some(({ beside }) => beside.length > 0) && <p className="mt-1 break-words">{t('inbox.why.file.beside.then')}</p>}
    </>
  )
}

/** What the check of the content found in a file that goes out. In a file nothing is hidden, so whoever says yes sends it too. */
function InFile({ file: { name, found, beside, isUnread } }: { file: Approval['inFiles'][number] }) {
  const { t, language } = useTexts()
  const about = { name: name === null ? t('inbox.why.file.noName') : visible(name) }
  const what = found.length === 0 ? null : replacedText(found, { t, list: (all) => new Intl.ListFormat(language).format(all) })
  return (
    <>
      {(isUnread || what !== null || beside.length === 0) && <p className="mt-1 break-words">{isUnread ? t('inbox.why.file.unread', about) : what === null ? t('inbox.why.file.holds', about) : t('inbox.why.file.found', { ...about, what })}</p>}
      {beside.length > 0 && <BesidePages name={about.name} beside={beside} />}
    </>
  )
}

/** It goes to somebody outside, and this stands on none of its pages. Whoever sends it has most often not thought of it, so each kind has a line with what it is called. */
function BesidePages({ name, beside }: { name: string; beside: Approval['inFiles'][number]['beside'] }) {
  const { t, language } = useTexts()
  const inWords = ({ what, count, names, inside }: (typeof beside)[number]): string => {
    const quoted = names.map((one) => (what === 'hidden_slides' ? visible(one) : t('inbox.why.file.beside.sheet', { name: visible(one) })))
    const words = t(`inbox.why.file.beside.${what}`, { count, names: new Intl.ListFormat(language).format(names.length > 0 && names.length < count && what !== 'hidden_cells' ? [...quoted, t('inbox.why.file.beside.more')] : quoted) })
    return inside === null ? words : t('inbox.why.file.beside.inside', { what: words, name: visible(inside) })
  }
  return (
    <div className="mt-1 break-words">
      <p>{t('inbox.why.file.beside', { name })}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {beside.map((one, at) => (
          <li key={at}>{inWords(one)}</li>
        ))}
      </ul>
    </div>
  )
}
