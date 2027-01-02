/** Where a model or a service that looks at texts is set up: the way to "Check everything" of it, and when that was done. */
import { useAnswer, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { MayCome } from '../ui/Page.tsx'
import { Pill } from '../ui/Pill.tsx'
import { longDateIn } from '../ui/time.ts'
import { type ProofKind, proofPath } from './address.ts'

/** A page with many of them asks the Runtime once. Nothing stands there where this one cannot be checked. */
export function ProofLine({ area, kind, name }: { area: string; kind: ProofKind; name: string }) {
  const { t, language } = useTexts()
  const known = useAnswer('proofs.list', { params: { area } })
  const { data } = known
  const its = data?.here.find((one) => one.kind === kind && one.name === name)
  if (!data) return <MayCome known={known} />
  if (!its) return null
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label">
      <Link to={proofPath(area, kind, name)} aria-label={t('proofs.last.of', { name: visible(its.title) })} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
        {t('proofs.last.do')}
      </Link>
      {its.checkedAt !== null && <Pill tone="good">{t('proofs.last.checked', { day: longDateIn(language, Date.parse(its.checkedAt), data.timeZone) })}</Pill>}
    </p>
  )
}
