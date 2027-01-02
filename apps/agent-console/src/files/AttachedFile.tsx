/** "Please see the attached letter" (docs/agents/letters-in-files.md): that a sentence stands in a letter that came as a file, and the way to that file for whoever reads the sentence. */
import { areaPath } from '../state/address.ts'
import { useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'

export interface AttachedFileProps {
  area: string
  /** The run in which it was read. Its page shows all files of the case. */
  run: string
  /** `name` null: this person may not read it, or it is not here any more. */
  file: { id: string; name: string | null } | null
}

export function AttachedFile({ area, run, file }: AttachedFileProps) {
  const { t } = useTexts()
  if (file === null) return null
  return (
    <p className="mt-1 text-label text-secondary" data-in-file={file.id}>
      {file.name === null ? t('runs.inFile.some') : <>{t('runs.inFile')} <Link to={areaPath(area, 'runs', run, 'files', file.id)} className="wrap-anywhere underline underline-offset-2"><bdi>{visible(file.name)}</bdi></Link></>}
    </p>
  )
}
