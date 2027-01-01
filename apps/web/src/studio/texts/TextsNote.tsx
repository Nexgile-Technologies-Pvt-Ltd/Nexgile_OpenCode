/** Above a project (#1771): shared texts that it has in an older version. Nothing changes before a person takes the newer one. */
import { Suspense, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollText } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useRead } from '../changes/use-read'
import { useLibraryWords } from './library-words'
import type { ProjectTextsProps } from './ProjectTextsDialog'

const ProjectTextsDialog = lazyPart(() => import('./ProjectTextsDialog').then(({ ProjectTextsDialog: dialog }) => ({ default: dialog })))
/** Texts whose names stand in the note. */
const NAMED = 3

export function TextsNote({ version, ...props }: Omit<ProjectTextsProps, 'onClose'> & { version: number }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const library = useLibraryWords(orgId)
  const { client, project } = props
  const read = useCallback((signal: AbortSignal) => client.call('studio.texts.ofProject', { params: { orgId, projectId: project.id } }, { signal }), [client, orgId, project.id, version]) // eslint-disable-line react-hooks/exhaustive-deps -- another version of the project can have other texts
  const { value } = useRead(read)
  const [isPutOff, setIsPutOff] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const older = value?.texts.filter(({ text, has }) => has !== null && has.version < text.version) ?? []
  const isShown = older.length > 0 && !isPutOff
  // Nobody misses this note when it could not be read: the project works as before
  return (
    <>
      {isShown && (
        <section aria-label={t(library.newerLabel)} className="flex min-w-0 shrink-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-border bg-accent-tint px-4 py-3 text-label-sm sm:px-8" data-texts-newer={older.length}>
          <ScrollText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
          <div className="min-w-0 flex-1 basis-72">
            <p className="font-medium">{t(library.newer, { count: older.length, number: formatNumber(older.length) })}</p>
            <p dir="auto" className="text-secondary wrap-anywhere">{older.slice(0, NAMED).map(({ text }) => written(text.title)).join(' · ')}{older.length > NAMED && ' …'}</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <SecondaryButton onClick={() => setIsOpen(true)} data-texts-look="">{t('studio.texts.newer.look')}</SecondaryButton>
            <SecondaryButton onClick={() => setIsPutOff(true)} data-texts-later="">{t('studio.store.newer.later')}</SecondaryButton>
          </div>
        </section>
      )}
      {isOpen && <Suspense><ProjectTextsDialog {...props} onClose={() => setIsOpen(false)} /></Suspense>}
    </>
  )
}
