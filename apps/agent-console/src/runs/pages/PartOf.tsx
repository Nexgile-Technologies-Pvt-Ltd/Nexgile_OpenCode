import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'

/** Beside the name of a run that another one has started: the case that it stands in. */
export function PartOf({ run: { subject, caseKey } }: { run: { subject: string | null; caseKey: string } }) {
  const { t } = useTexts()
  if (subject === null) return null
  return (
    <>
      {' '}
      · <bdi>{t('runs.partOf', { case: visible(caseKey) })}</bdi>
    </>
  )
}
