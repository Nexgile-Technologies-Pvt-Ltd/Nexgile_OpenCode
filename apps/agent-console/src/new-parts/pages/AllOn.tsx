/** In an area for tests: every part at once that can go on here, for whoever tries an agent with all of them (RDY-2, #2128). Where people work, each part is a decision of its own. */
import { useRef } from 'react'
import type { Answer } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import type { AllPartsProps } from './AllParts.tsx'
import { titleOf } from '../title.ts'
import { stageOf, titlesOf } from '../words.ts'
import { Refused } from './Refused.tsx'

export function AllOn({ area, all, waiting, at, refresh }: AllPartsProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const answer = useRef<Answer<'new_parts.turn'> | null>(null)
  const parts = [...all.values()].sort((one, other) => titleOf(texts, one.name).localeCompare(titleOf(texts, other.name), texts.language))
  const ready = parts.filter((part) => stageOf(part, all, waiting) === 'ready')
  const missing = parts.filter((part) => stageOf(part, all, waiting) === 'missing')
  const wanted = useRef(ready)
  return (
    <ReasonDialog
      label={t('newParts.all')}
      title={t('newParts.all.title')}
      confirm={t('newParts.all.now', { count: ready.length })}
      confirmLook="main"
      reasonLabel={t('newParts.why')}
      mayOpen={() => ready.length > 0}
      send={async (reason) => {
        wanted.current = ready
        answer.current = await client('new_parts.turn', { params: { area: area.id }, body: { parts: ready.map((one) => ({ part: one.name, on: true, replaces: one.change?.number ?? null })), reason } })
      }}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => wanted.current.every(({ name }) => all.get(name)?.state === 'on')}
      said={() => (answer.current?.parts.some(({ state }) => state === 'waits') ? t('newParts.said.waits') : t('newParts.all.said', { count: wanted.current.length }))}
      onDone={refresh}
      goesAway
    >
      <p>{t('newParts.all.which', { count: ready.length, parts: titlesOf(texts, ready.map(({ name }) => name)) })}</p>
      {missing.length > 0 && <p className="text-label">{t('newParts.all.missing', { count: missing.length, parts: titlesOf(texts, missing.map(({ name }) => name)) })}</p>}
      <p className="text-label text-secondary">{t('newParts.turnOn.then')}</p>
    </ReasonDialog>
  )
}
