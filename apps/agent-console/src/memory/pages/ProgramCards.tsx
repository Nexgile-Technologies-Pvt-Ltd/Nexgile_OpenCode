/** Beside what is remembered: how a program writes here, and what the programs may do that have an access key for it. */
import { useId } from 'react'
import { memoryCall } from '@nexgile/agent-spec/program-libraries'
import { type AreaOfMe, mayOpen, maySee, PAGES } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { CARD } from './AroundMemory.tsx'
import { MemoryRights } from './MemoryRights.tsx'

/** So many keys have a card here. The page of the keys has all of them. */
const MOST_KEYS = 3
const page = (path: string) => PAGES.find((one) => one.path === path)!

/** `kinds`: what an entry of the area can be, where the page knows it. */
export function ProgramCards({ area, kinds }: { area: AreaOfMe; kinds?: readonly string[] | undefined }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <>
      <section aria-labelledby={id} className={CARD}>
        <h2 id={id} className="mb-2 text-label-lg font-semibold">
          {t('memories.program')}
        </h2>
        <CopyText text={memoryCall(kinds)} name={t('memories.program.example')} label={t('memories.program.copy')} copied="memories.program.copied" notCopied="memories.program.notCopied" />
        <p className="mt-2 text-label">{t('memories.program.twice')}</p>
        {mayOpen(page('programs'), area) && (
          <div className="mt-2">
            <LinkButton to={areaPath(area.id, 'programs')}>{t('memories.program.more')}</LinkButton>
          </div>
        )}
      </section>
      {maySee({ needs: 'access_keys.list' }, area.roles) && <Keys area={area} />}
    </>
  )
}

function Keys({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('access_keys.list', { params: { area: area.id }, query: { role: 'memory', only: 'working', limit: MOST_KEYS } })
  const { data } = known
  const all = (
    <div className="mt-2">
      <LinkButton to={areaPath(area.id, 'access')}>{t('memories.program.keys.all')}</LinkButton>
    </div>
  )
  if (!data || data.keys.length === 0) {
    return (
      <section aria-labelledby={id} className={CARD}>
        <h2 id={id} className="text-label-lg font-semibold">
          {t('memories.program.keys')}
        </h2>
        <KnownPart known={known} isSecond>
          <p className="mt-1 text-label text-secondary">{t('memories.program.keys.none')}</p>
          {all}
        </KnownPart>
      </section>
    )
  }
  return data.keys.map(({ id: key, name, memory }, index) => (
    <section key={key} aria-labelledby={`${id}-${key}`} className={CARD}>
      <h2 id={`${id}-${key}`} className="mb-2 text-label-lg font-semibold wrap-anywhere">
        {t('memories.program.key', { name: visible(name) })}
      </h2>
      {memory && <MemoryRights memory={memory} />}
      {data.more && index === data.keys.length - 1 && all}
    </section>
  ))
}
