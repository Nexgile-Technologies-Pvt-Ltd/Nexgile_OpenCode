/** The form for a Git server: which one it is, in which repositories agents work, and what no push of theirs holds (docs/agents/repositories.md). */
import { ConnectionForm, type ConnectionFormProps } from '../../http-services/pages/ConnectionForm.tsx'
import { useTexts } from '../../state/console.tsx'
import { gitAllowsMore, lacksAddress, USUALLY_NOT_IN_CODE } from '../git-form.ts'
import { NeverSent } from './WebForm.tsx'

export function GitForm(props: Omit<ConnectionFormProps, 'kind' | 'words' | 'looser' | 'more' | 'lacks'>) {
  const { t } = useTexts()
  return (
    <ConnectionForm
      {...props} kind="git" looser={(before, now) => (gitAllowsMore(before, now) ? 'connect.git.second' : null)}
      more={(draft, set) => (
        <>
          <NeverSent area={props.area} draft={draft} set={set} name="connect.git.hide" hint="connect.git.hide.more" usual={USUALLY_NOT_IN_CODE} />
          <p className="text-label text-secondary">{t('connect.git.tried')}</p>
        </>
      )}
      lacks={(draft) => new Map(lacksAddress(draft) ? [['url', t('connect.problem.missing')]] : [])}
    />
  )
}
