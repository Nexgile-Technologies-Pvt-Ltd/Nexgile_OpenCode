/**
 * A day that is typed half, or a 31 February, is an empty text for a page, and so "no date" (#2529). A form is not sent with one (`@nexgile/ui/half-dates`). What is
 * saved without a form has to ask `saysHalfDate` before it saves, so a new field for a day or a time stands in a form, asks, or has its reason here.
 */
import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../..')
const SOURCES = ['apps/web/src', 'apps/agent-console/src']
const LEFT_OUT = /__tests__/
const DAY_FIELD = /\btype(?:=|: )(?:\{[^{}]*)?["'](?:date|time|datetime-local)["']/
/** A form of its own, or a dialog that is one. */
const FORM = /<form\b|<(?:SettingsDialog|ReasonDialog|ListForm|ChangeDialog|HostConnectionDialog|Frame)\b/

const IN_FORM = 'the page or the dialog around it is the form'
const NEEDED = 'an empty one is refused, with its own sentence'
const LOOKS = 'nothing is saved: it finds something by its day'
/** Why the field needs nothing of its own. */
const ELSEWHERE: Record<string, string> = {
  'apps/agent-console/src/agents/pages/UntilField.tsx': IN_FORM,
  'apps/agent-console/src/http-services/pages/Secret.tsx': 'asked in `use-edit.tsx`, and in the form of `EventSecret.tsx`',
  'apps/agent-console/src/inbox/pages/WhenField.tsx': NEEDED,
  'apps/agent-console/src/knowledge/pages/SourceFields.tsx': NEEDED,
  'apps/agent-console/src/knowledge/pages/WholeFilters.tsx': LOOKS,
  'apps/agent-console/src/schedules/pages/LeaveOutFields.tsx': 'only a whole day is added',
  'apps/agent-console/src/schedules/pages/TriesFields.tsx': NEEDED,
  'apps/agent-console/src/schedules/pages/WhenFields.tsx': NEEDED,
  'apps/agent-console/src/secrets/pages/AboutFields.tsx': IN_FORM,
  'apps/agent-console/src/secrets/pages/KeyFields.tsx': IN_FORM,
  'apps/agent-console/src/work-time/pages/WorkingTime.tsx': NEEDED,
  'apps/web/src/account/push/QuietCard.tsx': 'the times before come back',
  'apps/web/src/cloud/shared/SharePanel.tsx': NEEDED,
  'apps/web/src/company-map/drafts/CompareStep.tsx': 'asked in `useStanding`',
  'apps/web/src/company-map/versions/VersionList.tsx': LOOKS,
  'apps/web/src/company-map/write/RuleFields.tsx': IN_FORM,
  'apps/web/src/settings/pages/ConnectionParts.tsx': IN_FORM,
  'apps/web/src/settings/pages/UsagePage.tsx': LOOKS,
  'apps/web/src/specs/change-requests/RequestFields.tsx': IN_FORM,
  'apps/web/src/specs/controls/ControlSection.tsx': NEEDED,
  'apps/web/src/specs/demands/clause.tsx': IN_FORM,
  'apps/web/src/specs/differences/MustStay.tsx': IN_FORM,
  'apps/web/src/specs/guests/GuestList.tsx': NEEDED,
  'apps/web/src/specs/knowledge/FiltersFields.tsx': IN_FORM,
  'apps/web/src/specs/open-points/rule-dialogs.tsx': IN_FORM,
  'apps/web/src/specs/question-sets/SetFields.tsx': 'asked in `SetEditor.tsx`',
  'apps/web/src/specs/trackers/MappingForm.tsx': 'asked in `MappingPage.tsx`',
  'apps/web/src/specs/versions/ProjectHistoryPage.tsx': LOOKS,
  'apps/web/src/studio/ontology/questions/NumberFields.tsx': IN_FORM,
  'apps/web/src/studio/tests/ColumnsForm.tsx': IN_FORM,
  'apps/web/src/studio/tests/parts.tsx': IN_FORM,
}

test('each field for a day or a time stands in a form, or asks whether its day is whole', async () => {
  const found: Record<string, string> = {}
  for (const folder of SOURCES) {
    for await (const file of new Bun.Glob('**/*.tsx').scan({ cwd: join(root, folder) })) {
      const path = `${folder}/${file.replaceAll('\\', '/')}`
      if (LEFT_OUT.test(path)) continue
      const text = await Bun.file(join(root, path)).text()
      if (DAY_FIELD.test(text) && !FORM.test(text) && !text.includes('saysHalfDate(')) found[path] = ELSEWHERE[path] ?? ''
    }
  }
  expect(found).toEqual(ELSEWHERE)
})
