/** `work/<area>/forms`: what the person can hand in, and `forms/<id>`: one form. It is the start of a workflow by hand (docs/agents/starts.md), in other words. */
import type { Answer } from '../../api/client.ts'
import { NoSuchPage } from '../../shell/NoSuchPage.tsx'
import { StartByHand, type StartWords } from '../../starts/pages/StartByHand.tsx'
import { workPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { useFound } from '../useFound.tsx'
import type { WorkPageProps } from '../work-pages.ts'
import { Main } from '../WorkFrame.tsx'

type Start = Answer<'starts.list'>['starts'][number]

const WORDS: StartWords = { title: 'work.forms.of', go: 'work.forms.send', real: 'work.forms.real', started: 'work.forms.sent', there: 'work.forms.there', thereNew: 'work.forms.there.new', toThere: 'work.forms.toCase', toList: 'work.forms.all', person: 'work.forms.person' }

export function Forms({ area, look, rest: [id, ...more] }: WorkPageProps) {
  return <Main>{more.length > 0 ? <NoSuchPage /> : id === undefined ? <AllForms area={area} look={look} /> : <StartByHand key={id} area={area} id={id} words={WORDS} />}</Main>
}

const titleOf = ({ title, workflowTitle, workflow }: Start): string => title ?? workflowTitle ?? workflow

function AllForms({ area, look }: Pick<WorkPageProps, 'area' | 'look'>) {
  const { t, language } = useTexts()
  const known = useAnswer('starts.list', { params: { area: area.id } })
  const all = (known.data?.starts ?? []).filter(({ kind, isForYou }) => kind === 'manual' && isForYou).sort((a, b) => titleOf(a).localeCompare(titleOf(b), language))
  const { found, field } = useFound(all, { textsOf: (one) => [titleOf(one), one.workflowTitle], label: 'work.forms.search', said: 'work.forms.found' })
  return (
    <Page title={t('work.forms')} known={known}>
      {all.length === 0 ? (
        <Notice>{look?.contact ? t('work.forms.none.ask', { contact: visible(look.contact) }) : t('work.forms.none')}</Notice>
      ) : (
        <div className="space-y-4">
          {field}
          {found.length === 0 && <Notice>{t('work.forms.notFound')}</Notice>}
          <ul className="grid max-w-5xl gap-4 sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]">
            {found.map((one) => (
              <li key={one.id} className="relative min-w-0 rounded-xl border border-subtle p-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus hover:bg-fill-hover">
                <h2 className="text-label-lg font-semibold break-words">
                  <Link to={workPath(area.id, 'forms', one.id)} className="outline-none after:absolute after:inset-0 after:rounded-xl">
                    {visible(titleOf(one))}
                  </Link>
                </h2>
                {one.title !== null && one.workflowTitle !== null && one.workflowTitle !== one.title && <p className="text-label break-words text-secondary">{visible(one.workflowTitle)}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Page>
  )
}
