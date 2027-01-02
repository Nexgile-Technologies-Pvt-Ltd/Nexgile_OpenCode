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
/** A form of its own, or a dialog that is one. A dialog of the settings is one only where something is sent with it. */
const FORM = /<(?:ReasonDialog|ListForm|ChangeDialog|HostConnectionDialog|Frame)\b/
const isForm = (text: string): boolean => FORM.test(text) || (/<(?:form|SettingsDialog)\b/.test(text) && text.includes('onSubmit='))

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
      if (DAY_FIELD.test(text) && !isForm(text) && !text.includes('saysHalfDate(')) found[path] = ELSEWHERE[path] ?? ''
    }
  }
  expect(found).toEqual(ELSEWHERE)
})

/** What the form calls when it is sent: of `onSubmit={() => { setTried(true); void save('close') }}` it is `setTried` and `save`. */
function calledOnSubmit(text: string): Set<string> {
  const called = new Set<string>()
  for (const { index } of text.matchAll(/onSubmit=\{/g)) {
    let depth = 0
    let end = index + 'onSubmit='.length
    do depth += { '{': 1, '}': -1 }[text[end++]!] ?? 0
    while (depth > 0)
    const body = text.slice(index + 'onSubmit={'.length, end - 1)
    for (const [, name] of body.matchAll(/(?<![.\w])([a-z]\w*)\(/g)) called.add(name!)
    if (/^\w+$/.test(body.trim())) called.add(body.trim())
  }
  return called
}
/** Buttons beside the one that sends the form which do the same work: "Save and next". A press on one sends no form, so nobody asks about the day. */
function saidByButtons(text: string): string[] {
  const names = [...calledOnSubmit(text)].filter((name) => !/^(?:set[A-Z]|on[A-Z]|focus|run$|if$|void$)/.test(name))
  return names.filter((name) => new RegExp(`onClick=\\{(?:\\(\\w*\\) => )?(?:void )?${name}\\b`).test(text))
}
const AFTER = 'a question that comes after the form was sent'
const BACK = 'takes back what is stored, in a window without a day'
const BUTTONS: Record<string, string> = {
  'apps/web/src/settings/pages/LastDayDialog.tsx': 'takes the day away',
  'apps/web/src/specs/parity/runs/dialogs.tsx': AFTER,
  'apps/web/src/specs/parity/transition/dialogs.tsx': AFTER,
  'apps/web/src/specs/places/dialogs.tsx': BACK,
  'apps/web/src/specs/platform-upgrades/dialogs.tsx': BACK,
}

test('a button that saves beside the one of the form asks as well', async () => {
  expect(saidByButtons(`<form onSubmit={(e) => { e.preventDefault(); void save('close') }}><Button onClick={() => void save('next')} /></form>`)).toEqual(['save'])
  expect(saidByButtons('<form onSubmit={send}><Button onClick={send} /><Button onClick={onClose} /></form>')).toEqual(['send'])
  expect(saidByButtons('<form onSubmit={() => save()}><Button type="submit" /><Button onClick={() => saveAs()} /></form>')).toEqual([])
  const found: Record<string, string> = {}
  for (const folder of SOURCES) {
    for await (const file of new Bun.Glob('**/*.tsx').scan({ cwd: join(root, folder) })) {
      const path = `${folder}/${file.replaceAll('\\', '/')}`
      if (LEFT_OUT.test(path)) continue
      const text = await Bun.file(join(root, path)).text()
      if (DAY_FIELD.test(text) && saidByButtons(text).length > 0 && !text.includes('saysHalfDate(')) found[path] = BUTTONS[path] ?? ''
    }
  }
  expect(found).toEqual(BUTTONS)
})
