/** What a program may do with what agents remember, by its access key. The page of the keys shows it, and the page Memory. */
import type { Answer } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ownersInText } from '../owners.ts'

export function MemoryRights({ memory: { read, write, people } }: { memory: NonNullable<Answer<'access_keys.list'>['keys'][number]['memory']> }) {
  const texts = useTexts()
  const { t, language } = texts
  const names = (owners: readonly string[]): string => new Intl.ListFormat(language, { style: 'narrow' }).format(owners.map((name) => ownersInText(texts, name)))
  return (
    <p className="my-1 flex flex-wrap gap-2">
      {write.length > 0 && <Pill tone="good">{t('memories.owners.writes', { names: names(write) })}</Pill>}
      {read.length > 0 && <Pill tone="good">{t('memories.owners.reads', { names: names(read) })}</Pill>}
      {!people && <Pill>{t('memories.owners.noPeople')}</Pill>}
    </p>
  )
}
