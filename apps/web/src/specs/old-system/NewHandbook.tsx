/**
 * OLD-1: a handbook that somebody has on their computer, added where they are asked for it. It becomes a file of Knowledge as any other,
 * is followed until its text is read, and is then the one that is chosen.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useChangeFiles } from '../new-change/use-change-files'
import { canBeHandbook, type LooseFile } from './loose-files'
import type { ProjectParams } from './useOldSystem'

/** `more`: others can be chosen beside it. */
export function NewHandbook({ client, params, more, onRead }: { client: SpecsClient; params: ProjectParams; more: boolean; /** Its text is read and it can be compared. */ onRead(file: LooseFile): void }) {
  const { t, i18n } = useTranslation()
  const { orgId, projectId } = params
  const added = useChangeFiles({ client, orgId, projectId, before: [], locale: i18n.language || 'en', onSay: () => {} })
  /** Those that were read and are no handbook: a recording, or one that somebody moved meanwhile. */
  const [others, setOthers] = useState<readonly string[]>([])
  const [read, setRead] = useState<string | null>(null)
  const taken = useRef(new Set<string>())
  const latest = useRef(onRead)
  latest.current = onRead
  useEffect(() => {
    for (const { id, state } of added.files) {
      if (state !== 'ready' || taken.current.has(id)) continue
      taken.current.add(id)
      client.call('specs.knowledge.get', { params: { orgId, fileId: id } }).then(
        ({ file }) => {
          if (!canBeHandbook(file)) return setOthers((now) => [...now, file.name])
          setRead(file.name)
          latest.current(file)
        },
        // it can be chosen from the list
        () => taken.current.delete(id),
      )
    }
  }, [client, orgId, added.files])
  const reading = added.files.filter((f) => f.state === 'reading')
  const failed = [...added.files.filter((f) => f.state === 'unreadable').map((f) => f.name), ...others]
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-old-handbook-new="">
      <SecondaryButton disabled={added.isReading} aria-disabled={added.isReading} onClick={added.choose} data-old-handbook-add="">{t(more ? 'specs.oldSystem.compare.addAnother' : 'specs.oldSystem.compare.addFile')}</SecondaryButton>
      <p className="max-w-3xl text-foreground/70">{t('specs.oldSystem.compare.addFileHow')}</p>
      {/* said while it is on its way, and what came of it */}
      <div role="status" className="flex min-w-0 flex-col gap-1 empty:hidden">
        {added.percent !== null && <p>{t('specs.oldSystem.compare.sending', { percent: formatNumber(added.percent) })}</p>}
        {reading.map((f) => <p key={f.id} className="break-words" data-old-handbook-reading="">{t('specs.oldSystem.compare.reading', { name: f.name })}</p>)}
        {read !== null && reading.length === 0 && <p className="break-words" data-old-handbook-read="">{t('specs.oldSystem.compare.added', { name: read })}</p>}
        {failed.map((name) => <p key={name} className="break-words" data-old-handbook-failed="">{t('specs.oldSystem.compare.unreadable', { name })}</p>)}
      </div>
      {added.problems.map((problem, i) => <SpecsProblemNotice key={i} problem={problem} />)}
      {added.parts}
    </div>
  )
}
