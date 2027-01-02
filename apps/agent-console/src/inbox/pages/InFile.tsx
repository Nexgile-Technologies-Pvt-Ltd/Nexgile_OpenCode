/** Above what waits for somebody: the letter that says it came as a file, and whoever may open the file reads it here (docs/agents/letters-in-files.md). */
import { useTexts } from '../../state/console.tsx'
import { GivenFiles } from './GivenFiles.tsx'

/** `isAbove`: the notice above this one shows the same file already. */
export function InFile({ file, isAbove = false }: { file: string | null; isAbove?: boolean }) {
  const { t } = useTexts()
  return file !== null && (
    <div className="mt-1" data-in-file={file}>
      <p>{t(isAbove ? 'inbox.far.inFile.same' : 'inbox.far.inFile')}</p>
      {!isAbove && <GivenFiles text={file} hasPages />}
    </div>
  )
}
