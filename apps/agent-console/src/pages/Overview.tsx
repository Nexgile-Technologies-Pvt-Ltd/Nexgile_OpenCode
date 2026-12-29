/** The area, and what the person may do in it. */
import { type TextKey, withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useAnswer, useNow, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { clockIn } from '../ui/time.ts'
import { ContentRules } from './ContentRules.tsx'
import type { ConsolePageProps, Feature } from './index.ts'

/** With what an administrator writes in it, for an area whose agents talk with employees. */
const LOOK = { path: 'overview/look', load: async () => (await withLateTexts(import('./WorkLook.tsx'), 'content.change', 'look')).WorkLook }

const ROLES: Record<string, { name: TextKey; does: TextKey }> = {
  builder: { name: 'role.builder', does: 'role.builder.does' },
  approver: { name: 'role.approver', does: 'role.approver.does' },
  operator: { name: 'role.operator', does: 'role.operator.does' },
  auditor: { name: 'role.auditor', does: 'role.auditor.does' },
  administrator: { name: 'role.administrator', does: 'role.administrator.does' },
}

/** Only in an area where this part is on. */
const RULES = { path: 'overview/rules', load: async () => (await withLateTexts(import('./OrganizationRules.tsx'), 'rules')).OrganizationRules }

const NEW_PARTS: Record<Feature, { name: TextKey; does: TextKey }> = {
  a2a: { name: 'part.a2a', does: 'part.a2a.does' },
  alerts: { name: 'part.alerts', does: 'part.alerts.does' },
  answer_sources: { name: 'part.answerSources', does: 'part.answerSources.does' },
  budgets: { name: 'part.budgets', does: 'part.budgets.does' },
  channels: { name: 'part.channels', does: 'part.channels.does' },
  chat: { name: 'part.chat', does: 'part.chat.does' },
  computers: { name: 'part.computers', does: 'part.computers.does' },
  connections: { name: 'part.connections', does: 'part.connections.does' },
  event_addresses: { name: 'part.eventAddresses', does: 'part.eventAddresses.does' },
  files: { name: 'part.files', does: 'part.files.does' },
  flows: { name: 'part.flows', does: 'part.flows.does' },
  hosted: { name: 'part.hosted', does: 'part.hosted.does' },
  knowledge: { name: 'part.knowledge', does: 'part.knowledge.does' },
  knowledge_facts: { name: 'part.knowledgeFacts', does: 'part.knowledgeFacts.does' },
  mcp: { name: 'part.mcp', does: 'part.mcp.does' },
  memory: { name: 'part.memory', does: 'part.memory.does' },
  models: { name: 'part.models', does: 'part.models.does' },
  organization_rules: { name: 'part.organizationRules', does: 'part.organizationRules.does' },
  outside_index: { name: 'part.outsideIndex', does: 'part.outsideIndex.does' },
  programs: { name: 'part.programs', does: 'part.programs.does' },
  quality: { name: 'part.quality', does: 'part.quality.does' },
  questions: { name: 'part.questions', does: 'part.questions.does' },
  run_questions: { name: 'part.runQuestions', does: 'part.runQuestions.does' },
  runs: { name: 'part.runs', does: 'part.runs.does' },
  schedules: { name: 'part.schedules', does: 'part.schedules.does' },
  sealed_box: { name: 'part.sealedBox', does: 'part.sealedBox.does' },
  settings: { name: 'part.settings', does: 'part.settings.does' },
  signs: { name: 'part.signs', does: 'part.signs.does' },
  tours: { name: 'part.tours', does: 'part.tours.does' },
  usage: { name: 'part.usage', does: 'part.usage.does' },
  web: { name: 'part.web', does: 'part.web.does' },
}

/** What an administrator switched on for this area alone. Nothing here where nothing is on. */
function NewParts({ features }: { features: readonly Feature[] }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="new-parts" className="mt-6 max-w-prose">
      <h2 id="new-parts" className="mb-2 text-label-lg font-semibold">
        {t('overview.newParts')}
      </h2>
      <dl className="divide-y divide-subtle rounded-lg border bg-paper">
        {features.map((feature) => (
          <div key={feature} className="px-4 py-3">
            <dt className="font-medium">{t(NEW_PARTS[feature].name)}</dt>
            <dd className="text-secondary">{t(NEW_PARTS[feature].does)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-label text-secondary">{t('overview.newParts.where')}</p>
    </section>
  )
}

export function Overview({ area, me }: ConsolePageProps) {
  const { t, language } = useTexts()
  const known = useAnswer('area.get', { params: { area: area.id } })
  const now = useNow()
  return (
    <Page title={area.name} known={known}>
      <section aria-labelledby="roles" className="max-w-prose">
        <h2 id="roles" className="mb-2 text-label-lg font-semibold">
          {t('overview.roles')}
        </h2>
        <dl className="divide-y divide-subtle rounded-lg border bg-paper">
          {area.roles.map((role) => (
            <div key={role} className="px-4 py-3">
              <dt className="font-medium break-words">{ROLES[role] ? t(ROLES[role].name) : role}</dt>
              <dd className="text-secondary">{t(ROLES[role]?.does ?? 'role.ofPackage.does')}</dd>
            </div>
          ))}
        </dl>
      </section>
      {known.data && <p className="mt-6 text-label text-secondary">{t('overview.timeZone', { zone: known.data.timeZone, time: clockIn(language, now, known.data.timeZone) })}</p>}
      {known.data?.features && <NewParts features={known.data.features} />}
      {known.data?.features?.includes('organization_rules') && <OpenPage page={RULES} area={area.id} refresh={() => void known.refresh()} />}
      {known.data?.features?.includes('chat') && <OpenPage page={LOOK} area={area} me={me} />}
      {known.data && <ContentRules area={area} me={me} content={known.data.content} refresh={() => void known.refresh()} />}
    </Page>
  )
}
