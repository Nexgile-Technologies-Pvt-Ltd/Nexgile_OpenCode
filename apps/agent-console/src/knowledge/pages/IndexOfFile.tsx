/** The index of a base in an area whose connections only the settings file names: what stands there, and who can change it. */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { IndexNow } from '../index-names.ts'
import { IndexShown } from './IndexShown.tsx'

export function IndexOfFile({ now }: Pick<IndexNow, 'now'>) {
  const { t } = useTexts()
  return (
    <div className="max-w-4xl space-y-4">
      {now && <IndexShown held={now} />}
      <Notice>{t(now ? 'connect.closed.file' : 'bases.index.onlyInFile')}</Notice>
    </div>
  )
}
