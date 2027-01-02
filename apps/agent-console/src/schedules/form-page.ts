/** The form of a schedule, for whoever opens one or writes a new one. The list does without it, so a start does not load it. */
import { withLateTexts } from '../i18n/index.ts'

export const SCHEDULE_FORM = { path: 'schedules/form', load: async () => (await withLateTexts(import('./pages/ScheduleForm.tsx'), 'changes', 'chosen', 'inbox.field', 'runs.budget', 'schedules', 'schedules.call', 'schedules.calls', 'sending', 'setting', 'starts', 'starts.form', 'starts.refused')).ScheduleForm }
