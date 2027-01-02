import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { AttachedFile } from '../../files/AttachedFile.tsx'
import type { Report } from '../danger.ts'

type Read = Pick<Report, 'sentences' | 'words' | 'person'>
/** Why nobody here can read it, and whom they can ask. */
export const whyUnread = (t: Texts['t'], { words, person }: Read): string =>
  words === 'hidden' ? t('danger.unread.hidden') : words === 'shown' ? t('danger.unread.gone') : person?.name ? t('danger.unread.others', { name: visible(person.name) }) : t('danger.unread.others.somebody')

/** The sentences as they stand in the letter, or why they do not stand here. */
export function Sentences({ area, report }: { area: string; report: Read & Pick<Report, 'file' | 'run'> }) {
  const { t } = useTexts()
  return (
    <>
      {report.sentences === null ? <p>{whyUnread(t, report)}</p> : (
        <div className="space-y-2">{report.sentences.map((one, n) => <blockquote key={n} className="break-words"><bdi>{t('runs.quoted', { text: visible(one) })}</bdi></blockquote>)}</div>
      )}
      <AttachedFile area={area} run={report.run.id} file={report.file} />
    </>
  )
}
