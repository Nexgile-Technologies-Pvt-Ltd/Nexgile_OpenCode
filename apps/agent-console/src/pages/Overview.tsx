/** The area, and what the person may do in it. */
import { type TextKey, withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useAnswer, useNow, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { clockIn } from '../ui/time.ts'
import { ContentRules } from './ContentRules.tsx'
import type { ConsolePageProps, Feature } from './index.ts'

/** With what an administrator writes in it, for an area whose agents talk with employees. */
const LOOK = { path: 'overview/look', load: async () => (await withLateTexts(import('./WorkLook.tsx'), 'content.change', 'look', 'settingsOff', 'shell.nobodyElse')).WorkLook }

const ROLES: Record<string, { name: TextKey; does: TextKey }> = {
  builder: { name: 'role.builder', does: 'overview.role.builder' },
  approver: { name: 'role.approver', does: 'overview.role.approver' },
  operator: { name: 'role.operator', does: 'overview.role.operator' },
  auditor: { name: 'role.auditor', does: 'overview.role.auditor' },
  administrator: { name: 'role.administrator', does: 'overview.role.administrator' },
}

/** Only in an area where this part is on. */
const RULES = { path: 'overview/rules', load: async () => (await withLateTexts(import('./OrganizationRules.tsx'), 'models.goesTo', 'rules')).OrganizationRules }

/** Six numbers of the runs of this area, only where this part is on. */
const CARDS = { path: 'overview/runs', load: async () => (await withLateTexts(import('../runs/pages/CardsOfRuns.tsx'), 'runs.cards', 'runs.find')).CardsOfRuns }

/** Only as long as no release is active in the area. */
const FIRST_STEPS = { path: 'overview/first-steps', load: async () => (await withLateTexts(import('./FirstSteps.tsx'), 'firstSteps')).FirstSteps }

/** Only for whoever may change it: everybody else reads it where a request can be read in two ways. */
const TAKE_BACK = { path: 'overview/take-back', load: async () => (await withLateTexts(import('../take-back/TakeBackTime.tsx'), 'content.change', 'shell.nobodyElse', 'takeBack')).TakeBackTime }
const WRITING = { path: 'overview/writing', load: async () => (await withLateTexts(import('../writing/pages/HowWritten.tsx'), 'content.change', 'shell.nobodyElse', 'writing')).HowWritten }

const NEW_PARTS = { path: 'overview/new-parts', load: async () => (await import('../new-parts/pages/PartsThatAreOn.tsx')).PartsThatAreOn }

export function Overview({ area, me }: ConsolePageProps) {
  const { t, language } = useTexts()
  const known = useAnswer('area.get', { params: { area: area.id } })
  const now = useNow()
  return (
    <Page title={area.name} known={known}>
      {known.data?.firstSteps && <OpenPage page={FIRST_STEPS} area={area} steps={known.data.firstSteps} />}
      {known.data?.features?.includes('runs') && <OpenPage page={CARDS} area={area} />}
      <section aria-labelledby="roles" className="max-w-prose">
        <h2 id="roles" className="mb-2 text-label-lg font-semibold">
          {t('overview.roles')}
        </h2>
        <dl className="divide-y divide-subtle rounded-lg border bg-paper">
          {area.roles.map((role) => (
            <div key={role} className="px-4 py-3">
              <dt className="font-medium break-words">{ROLES[role] ? t(ROLES[role].name) : role}</dt>
              <dd className="text-secondary">{t(ROLES[role]?.does ?? 'overview.role.ofPackage')}</dd>
            </div>
          ))}
        </dl>
      </section>
      {known.data && <p className="mt-6 text-label text-secondary">{t('overview.timeZone', { zone: known.data.timeZone, time: clockIn(language, now, known.data.timeZone) })}</p>}
      {known.data?.features && <OpenPage page={NEW_PARTS} area={area} features={known.data.features} />}
      {known.data?.features?.includes('organization_rules') && <OpenPage page={RULES} area={area.id} timeZone={known.data.timeZone} refresh={() => void known.refresh()} />}
      {known.data?.features?.includes('chat') && <OpenPage page={LOOK} area={area} me={me} />}
      {known.data && <ContentRules area={area} me={me} content={known.data.content} refresh={() => void known.refresh()} />}
      {known.data?.features?.includes('settings') && area.roles.includes('administrator') && (
        <>
          <OpenPage page={WRITING} area={area} me={me} />
          <OpenPage page={TAKE_BACK} area={area} me={me} />
        </>
      )}
    </Page>
  )
}
