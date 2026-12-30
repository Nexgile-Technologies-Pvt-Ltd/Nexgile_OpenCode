/** SGN-10: what the activity of a project tells a guest is a list of what is shown, so that something new is not told by itself. */
import { describe, expect, test } from 'bun:test'
import { AUDIT_ACTIONS } from '../../audit/catalogue.ts'
import { VERBS_TOLD_IN_PROJECT } from '../../audit/project-feed.ts'
import { GROUPS_FOR_GUESTS, VERBS_FOR_GUESTS } from '../activity-for-guests.ts'

const shown = new Set<string>(VERBS_FOR_GUESTS)

describe('the activity of a guest', () => {
  test('every group and every single verb of the list is there', () => {
    for (const group of GROUPS_FOR_GUESTS) expect({ group, verbs: VERBS_FOR_GUESTS.some((verb) => verb.startsWith(`specs.${group}.`)) }).toEqual({ group, verbs: true })
    for (const verb of VERBS_FOR_GUESTS) expect({ verb, isTold: Object.hasOwn(AUDIT_ACTIONS, verb) || VERBS_TOLD_IN_PROJECT.includes(verb) }).toEqual({ verb, isTold: true })
    // a file that goes to another project: each of the two has its own line, and none has the name of the action
    expect(['specs.knowledge.file_moved_out', 'specs.knowledge.file_moved_in', 'specs.knowledge.file_moved'].map((verb) => shown.has(verb))).toEqual([true, true, false])
    expect(shown.size).toBe(VERBS_FOR_GUESTS.length)
  })

  test('the documents, the work, the tests and the approvals are told', () => {
    for (const verb of ['specs.spec.created', 'specs.document.changed', 'specs.phase.approved', 'specs.work_item.created', 'specs.test_run.completed', 'specs.open_point.decided', 'specs.knowledge.file_added', 'specs.comment.thread_created', 'specs.suggestion.accepted'])
      expect({ verb, isShown: shown.has(verb) }).toEqual({ verb, isShown: true })
  })

  test('nothing of its guests, its people, its settings, its connections, its code, its feedback or its planning', () => {
    const hidden = /^specs\.(guest|member|area_member|repository|repo|tracker|pr_sync|new_code|code_\w+|drift|difference|systems|publishing|figma|feedback|demand|demands|demand_list|scope|release|release_\w+|change_request|urgent_fix|question_set|expert_interview|old_\w+|parity\w*|recovery_run|programme\w*|restricted|private_area|approval_policy|approval_template|test_agent_run|test_accounts)\./
    expect(VERBS_FOR_GUESTS.filter((verb) => hidden.test(verb))).toEqual([])
    // of groups that hold both: the roadmap, the shares, and where the files of Knowledge come from
    for (const verb of ['specs.phase.created', 'specs.document.shared', 'specs.document.share_changed', 'specs.project.writing_rules_added', 'specs.project.builtin_skills_updated', 'specs.knowledge.connection_created', 'specs.knowledge.source_created', 'specs.knowledge.mail_address_made', 'specs.knowledge.file_kept_private'])
      expect({ verb, isAction: Object.hasOwn(AUDIT_ACTIONS, verb), isShown: shown.has(verb) }).toEqual({ verb, isAction: true, isShown: false })
  })
})
