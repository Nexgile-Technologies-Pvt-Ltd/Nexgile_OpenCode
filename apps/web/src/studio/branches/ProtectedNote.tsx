/** Above every page of a branch that only those who may release the project change (BLD-8), for everybody else who could change the project. */
import { useTranslation } from 'react-i18next'
import { ShieldCheck } from 'lucide-react'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { LINE } from '../layout'
import { studioProjectPath } from '../paths'

export default function ProtectedNote({ name, orgSlug, projectId, isOnGit }: { name: string; orgSlug: string; projectId: string; /** The page has the button beside it. */ isOnGit: boolean }) {
  const { t } = useTranslation()
  return (
    <div className={`${LINE} bg-fill-selected`} data-protected-branch={name}>
      <p dir="auto" className="min-w-0 flex-1 basis-72 wrap-anywhere"><ShieldCheck aria-hidden="true" className="me-2 inline-block size-4 align-text-bottom text-accent" />{t('studio.branches.protectedNote', { name })}</p>
      {!isOnGit && <ShellLink href={studioProjectPath(orgSlug, projectId, 'git')} className={LINK} data-to-branches="">{t('studio.branches.protectedLink')}</ShellLink>}
    </div>
  )
}
