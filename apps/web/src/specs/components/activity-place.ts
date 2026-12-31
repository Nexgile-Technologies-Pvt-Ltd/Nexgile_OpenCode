/**
 * What a line of a project's history is about, by its name, and its page (#1865): the release that was frozen, the file that was renamed, the
 * test run that is deleted. The platform reads the name with the entry (`about`), so it is what the reader may open and as it is called now. What
 * was deleted has its name and no page.
 */
import type { SpecActivityEntry, SpecProjectDetail } from '@nexgile/platform-client'
import { apart, shortName } from '../../shell/display'
import { SETTINGS_TAB_KEYS } from '../pages/settings-groups'
import {
  aiTestSetPath, automationPath, changePath, configTablesPath, cutoverPath, databaseImportPath, demandsPath, designPath, differencePath, drawingPath, feedbackConnectPath, feedbackItemPath, knowledgeDeletedPath,
  knowledgeFilePath, knowledgeFolderPath, knowledgeSourcePath, lostProgramPath, mergePath, oldSpecsPlanPath, oldSystemPath, openPointPath, parityPath, programmeReleasesPath, projectHistoryPath, projectPath, projectRequestPath, projectSettingsPath, questionSetPath,
  releasePath, releasesPath, type SettingsTab, sharedRequirementsPath, skillProposalPath, skillsPath, templatesPath, type TemplateTab, testBugPath, testCasePath, testDataSetPath, testRunPath, themePath, unusedCodePath, uploadedCodePath, urgentFixPath, workItemPath,
  workItemsPath,
} from '../paths'
import { seesLess, visibleSettingsTabs } from '../permissions'

export interface ActivityPlace {
  label: string
  /** Null for what was deleted, and for what has no page of its own. */
  href: string | null
  /** The whole label, when `label` is cut. */
  whole?: string
}

export interface ActivityPlaceAt {
  orgSlug: string
  projectKey: string
  t: (key: string, values?: Record<string, string>) => string
  /** The tabs of the project's settings that the reader may open; without them, a line about a setting has no link. */
  settings?: readonly SettingsTab[]
}

/** The settings that a line may link to: none for a guest or somebody with a part of the project, who have no settings. */
export const linkedSettings = (project: SpecProjectDetail): readonly SettingsTab[] => (seesLess(project) ? [] : visibleSettingsTabs(project))

type About = { id: string; number: string | undefined; data: SpecActivityEntry['data']; verb: string; settings: readonly SettingsTab[] }
type Page = (org: string, key: string, of: About) => string | null

const numbered = (to: (org: string, key: string, number: number) => string): Page => (org, key, { number }) => (number && /^[1-9][0-9]{0,8}$/.test(number) ? to(org, key, Number(number)) : null)
const settings = (tab: SettingsTab): Page => (org, key, { settings: open }) => (open.includes(tab) ? projectSettingsPath(org, key, tab) : null)
const VIEW_KINDS = ['table', 'board', 'roadmap'] as const

/** The page of each kind of thing that the platform names (`activity-about.ts`); null: it has none. */
export const PAGES: Readonly<Record<string, Page | null>> = {
  // a page that read the specs and the documents names them itself (`versions/timeline-model.ts`)
  spec: null,
  spec_document: (org, key, { id }) => projectHistoryPath(org, key, id),
  work_item: (org, key, { data }) => (typeof data.item === 'string' ? workItemPath(org, key, data.item) : null),
  test_case: numbered(testCasePath),
  test_bug: numbered(testBugPath),
  test_run: (org, key, { id }) => testRunPath(org, key, id),
  test_data: (org, key, { id }) => testDataSetPath(org, key, id),
  ai_test_set: (org, key, { id }) => aiTestSetPath(org, key, id),
  open_point: numbered(openPointPath),
  change_request: numbered(changePath),
  // one that is only planned has no page yet, and its row in the list has everything of it
  release: (org, key, { id, verb }) => (verb === 'specs.release.frozen' ? releasePath(org, key, id) : `${releasesPath(org, key)}#release-${encodeURIComponent(id)}`),
  programme_release: (org, key, { id }) => programmeReleasesPath(org, key, id),
  // the programme that the project is in, or a project of the programme: its key comes as the number
  spec_project: (org, _, { number }) => (number ? projectPath(org, number) : null),
  spec_term: settings('terms'),
  phase: (org, key) => workItemsPath(org, key, 'roadmap'),
  spec_design_category: (org, key) => designPath(org, key),
  saved_view: (org, key, { id, data }) => {
    const kind = VIEW_KINDS.find((one) => one === data.kind)
    return kind ? `${workItemsPath(org, key, kind)}?view=${encodeURIComponent(id)}` : null
  },
  demand_list: (org, key, { id }) => demandsPath(org, key, `?list=${encodeURIComponent(id)}`),
  demand: (org, key, { data }) => demandsPath(org, key, typeof data.list_id === 'string' ? `?list=${encodeURIComponent(data.list_id)}` : ''),
  feedback_item: numbered((org, key, number) => feedbackItemPath(org, key, `FB-${number}`)),
  feedback_theme: numbered((org, key, number) => themePath(org, key, `THM-${number}`)),
  feedback_sender: (org, key) => feedbackConnectPath(org, key),
  knowledge_file: (org, key, { id }) => knowledgeFilePath(org, key, id),
  knowledge_folder: (org, key, { id }) => knowledgeFolderPath(org, key, id),
  knowledge_source: (org, key, { id }) => knowledgeSourcePath(org, key, id),
  // where it can be brought back from
  knowledge_deletion: (org, key) => knowledgeDeletedPath(org, key),
  parity_plan: (org, key, { id }) => `${parityPath(org, key)}?plan=${encodeURIComponent(id)}`,
  cutover_plan: (org, key, { id }) => `${cutoverPath(org, key)}?plan=${encodeURIComponent(id)}`,
  product_merge: (org, key) => mergePath(org, key),
  old_system: (org, key) => oldSystemPath(org, key),
  old_spec_plan: (org, key, { id }) => oldSpecsPlanPath(org, key, id),
  lost_program: (org, key, { id }) => lostProgramPath(org, key, id),
  config_table: (org, key, { id }) => configTablesPath(org, key, id),
  usage_list: (org, key) => unusedCodePath(org, key),
  spec_code_import: (org, key, { id, verb }) => (verb.startsWith('specs.code_upload.') ? uploadedCodePath(org, key, id) : databaseImportPath(org, key, id)),
  question_set: (org, key, { id }) => questionSetPath(org, key, id),
  project_request: (org, key, { id }) => projectRequestPath(org, key, id),
  shared_requirement: (org, key, { id }) => sharedRequirementsPath(org, key, id),
  urgent_fix: (org, key, { id }) => urgentFixPath(org, key, id),
  spec_drawing: (org, key, { id }) => drawingPath(org, key, id),
  spec_attachment: null,
  automation: (org, key, { id }) => automationPath(org, key, id),
  skill_proposal: (org, key, { id }) => skillProposalPath(org, key, id),
  tracker_project: settings('tickets'),
  spec_project_repository: settings('repositories'),
}

/** The letters before a number, as people write them; the others are known by their name alone. */
const PREFIX: Readonly<Record<string, string>> = { test_case: 'TC-', test_bug: 'BUG-', feedback_item: 'FB-', feedback_theme: 'THM-', open_point: 'OP-', change_request: 'CR-', demand: '' }

/** The tab of the settings in which a line about a setting was made; the first that fits. `of`: which tab of Templates, while the page has some (DPH-2). */
const SETTING_OF: ReadonlyArray<[verb: RegExp, tab: SettingsTab, of?: TemplateTab]> = [
  [/^specs\.project\.(?:updated|writing_rules_added)$/, 'general'],
  [/^specs\.member\./, 'members'],
  [/^specs\.area_member\./, 'parts'],
  [/^specs\.guest\./, 'guests'],
  [/^specs\.(?:repository|code_owner)\./, 'repositories'],
  [/^specs\.pr_sync\./, 'pull-requests'],
  [/^specs\.(?:drift|new_code)\.settings_changed$/, 'drift-checks'],
  [/^specs\.feedback\.form_/, 'feedback-form'],
  [/^specs\.requirement_cases\./, 'templates', 'feature'],
  [/^specs\.writing_standard\./, 'templates', 'change'],
  [/^specs\.template\./, 'templates'],
  [/^specs\.term\./, 'terms'],
  [/^specs\.variants\./, 'variants'],
  [/^specs\.approval_default\./, 'approvals'],
  [/^specs\.work_item_statuses\./, 'statuses'],
  [/^specs\.design_category\./, 'design-categories'],
  [/^specs\.test_accounts\./, 'test-accounts'],
  [/^specs\.security_contacts\./, 'security-contacts'],
  [/^specs\.standards\./, 'standards'],
  [/^specs\.urgent_fix\.settings_changed$/, 'urgent-fixes'],
  [/^specs\.project_request\.settings_changed$/, 'requests'],
  [/^specs\.programme\./, 'programmes'],
  [/^specs\.tracker\./, 'tickets'],
  [/^specs\.figma\./, 'figma'],
  [/^specs\.publishing\.project_changed$/, 'publishing'],
]

/** The setting that a line is about, for whoever may open it. */
function settingOf(entry: SpecActivityEntry, at: ActivityPlaceAt): ActivityPlace | null {
  const [, tab, of] = SETTING_OF.find(([verb]) => verb.test(entry.verb)) ?? []
  return tab && at.settings?.includes(tab) ? { label: at.t('specs.project.activity.settingsTab', { tab: at.t(SETTINGS_TAB_KEYS[tab]) }), href: of ? templatesPath(at.orgSlug, at.projectKey, of) : projectSettingsPath(at.orgSlug, at.projectKey, tab) } : null
}

/** The thing that a line is about; null when the entry does not name one. Long names are shortened. */
export function thingOfEntry(entry: SpecActivityEntry, at: ActivityPlaceAt): ActivityPlace | null {
  const { about, objectType, objectId, data, verb } = entry
  // a difference between the text and the code has a number and no name
  if (objectType === 'drift_difference' && typeof data.number === 'number') return { label: at.t('specs.differences.sheetTitle', { number: String(data.number) }), href: differencePath(at.orgSlug, at.projectKey, data.number) }
  if (verb === 'specs.project.builtin_skills_updated') return { label: at.t('specs.project.tabs.skills'), href: skillsPath(at.orgSlug, at.projectKey) }
  if (!about) return settingOf(entry, at)
  const prefix = PREFIX[objectType]
  const labelled = (name: string) =>
    objectType === 'work_item' && typeof data.item === 'string' ? `${data.item} ${name}`
    : prefix !== undefined && about.number ? `${prefix}${about.number} ${name}`
    : name
  const [label, whole] = [labelled(apart(shortName(about.name))), labelled(apart(about.name))]
  const place = whole === label ? { label } : { label, whole }
  if (about.isGone && objectType !== 'knowledge_deletion') return { ...place, href: null }
  const page = Object.hasOwn(PAGES, objectType) ? PAGES[objectType] : null
  return { ...place, href: page?.(at.orgSlug, at.projectKey, { id: objectId, number: about.number, data, verb, settings: at.settings ?? [] }) ?? null }
}

/** What tells two places apart: entries that say the same about two things are two lines. */
export const placeKey = (place: ActivityPlace | null): string => (place ? `${place.href ?? ''}\n${place.whole ?? place.label}` : '')
