/** What a key may do that was made for one example (TLK-3): these things with one workflow or one agent, and nothing else. */
import { useTexts } from '../../state/console.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { visible } from '../../ui/outside.ts'
import type { AccessKey } from './OneKey.tsx'

export function ProgramRights({ program }: { program: NonNullable<AccessKey['program']> }) {
  const { t } = useTexts()
  return (
    <>
      <p className="text-label break-words">{t(`keys.for.program.${program.kind}`, { name: visible(program.name), package: visible(program.package) })}</p>
      <p className="mt-1 flex flex-wrap gap-1 text-label">
        {program.may.map((one) => <Pill key={one} tone="good">{t(`keys.may.${one}`)}</Pill>)}
      </p>
    </>
  )
}
