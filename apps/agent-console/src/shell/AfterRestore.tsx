/**
 * What stands over every page of an area whose actions wait, because the database came back from a backup (docs/agents/restore.md), and where
 * an operator opens the area again. Or that this whole Runtime is a copy to look at (docs/agents/hosted-runtime.md#back-to-a-moment), or one to
 * try something (docs/agents/copies.md). Hardly anybody ever sees it, so a start only asks whether it is needed, and loads the rest then.
 */
import { useState } from 'react'
import { withLateTexts } from '../i18n/index.ts'
import { useAnswer } from '../state/console.tsx'
import { OpenPage } from './OpenPage.tsx'

const ONLY_LOOK = { path: 'shell/only-look', load: async () => (await withLateTexts(import('./OnlyLook.tsx'), 'restore')).OnlyLook }
const IS_A_COPY = { path: 'shell/is-a-copy', load: async () => (await withLateTexts(import('./IsACopy.tsx'), 'restore')).IsACopy }
const RESTORED = { path: 'shell/restored', load: async () => (await withLateTexts(import('./Restored.tsx'), 'access', 'restore')).Restored }

export function AfterRestore({ area }: { area: { id: string; roles: readonly string[] } }) {
  const { data, at, refresh } = useAnswer('recovery.get', { params: { area: area.id } })
  /** This person has sent it. Whether it was done, the Runtime says, also when its answer to that got lost. */
  const [isSent, setSent] = useState(false)
  const isWaiting = data !== undefined && data.recovery !== null && data.recovery.openedAt === null
  return (
    <div className="px-4 has-[>*>*]:pt-3 print:hidden">
      {data?.isLook && <OpenPage page={ONLY_LOOK} />}
      {data?.copy && <OpenPage page={IS_A_COPY} copy={data.copy} timeZone={data.timeZone} />}
      {data !== undefined && !data.isLook && data.recovery !== null && (isWaiting || isSent) && (
        <OpenPage page={RESTORED} area={area} known={{ ...data, recovery: data.recovery }} at={at} isWaiting={isWaiting} refresh={refresh} onSend={() => setSent(true)} />
      )}
    </div>
  )
}
