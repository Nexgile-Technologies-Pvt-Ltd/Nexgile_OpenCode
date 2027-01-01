/**
 * The permission matrix of PLT-04 step 2, written out cell by cell: every action × every role. A change of POLICY
 * that does not change this table (and the issue's matrix) fails here.
 */
import { describe, expect, test } from 'bun:test'
import { ORG_ROLES, type OrgRole } from '@nexgile/platform-client'
import { ACTIONS, isAction, RESOURCE_ONLY_ACTION_NAMES, type Action } from './actions.ts'
import { actionsOfRole, POLICY, roleAllows } from './policy.ts'

// owner admin editor viewer; R = only a resource grant gives it
const MATRIX: Record<Action, string> = {
  'org.read': '✓ ✓ ✓ ✓',
  'org.update': '✓ ✓ · ·',
  'org.delete': '✓ · · ·',
  'org.restore': '✓ · · ·',
  'org.transfer': '✓ · · ·',
  'org.export': '✓ ✓ · ·',
  'member.list': '✓ ✓ ✓ ✓',
  'member.leave': '✓ ✓ ✓ ✓',
  'member.invite': '✓ ✓ · ·',
  'member.remove': '✓ ✓ · ·',
  'member.role.update': '✓ ✓ · ·',
  'guest.manage': '✓ ✓ · ·',
  'role.manage': '✓ ✓ · ·',
  'rules.manage': '✓ ✓ · ·',
  'repo.list': '✓ ✓ ✓ ✓',
  'git.installation.manage': '✓ ✓ · ·',
  'knowledge.connect': '✓ ✓ · ·',
  'knowledge.erase': '✓ ✓ · ·',
  'secret.org.read': '✓ ✓ · ·',
  'secret.org.manage': '✓ ✓ · ·',
  'audit.read': '✓ ✓ · ·',
  'usage.read': '✓ ✓ · ·',
  'budget.manage': '✓ ✓ · ·',
  'api_token.service.manage': '✓ ✓ · ·',
  'billing.manage': '✓ · · ·',
  'org.sso.manage': '✓ · · ·',
  'test_data.real': '✓ · · ·',
  'directory.sync': '✓ ✓ · ·',
  'workspace.list': '✓ ✓ ✓ ✓',
  'workspace.create': '✓ ✓ ✓ ·',
  'workspace.manage': '✓ ✓ · ·',
  'workspace.repository.allow': '✓ · · ·',
  'cowork.approve': '✓ ✓ ✓ ·',
  'cowork.browser.sign_ins': '✓ ✓ ✓ ·',
  'cowork.browser.use': '✓ ✓ ✓ ·',
  'cowork.comment': '✓ ✓ ✓ ·',
  'cowork.files.change': '✓ ✓ ✓ ·',
  'cowork.merge': '✓ ✓ ✓ ·',
  'cowork.settings': '✓ ✓ ✓ ·',
  'cowork.sources.use': '✓ ✓ ✓ ·',
  'cowork.terminal': '✓ ✓ ✓ ·',
  'cowork.threads.start': '✓ ✓ ✓ ·',
  'org.addresses.manage': '✓ ✓ · ·',
  'org.installation.manage': '✓ ✓ · ·',
  'org.customer_key.read': '✓ ✓ · ·',
  'org.customer_key.manage': '✓ · · ·',
  'machine.read': '✓ ✓ · ·',
  'machine.manage': '✓ ✓ · ·',
  'environment.read': '✓ ✓ ✓ ✓',
  'environment.manage': '✓ ✓ · ·',
  'workspace.connect': 'R R R R',
  'workspace.secret.manage': 'R R R R',
  'workspace.tasks.read': 'R R R R',
  'workspace.tasks.run': 'R R R R',
  'workspace.tasks.manage': 'R R R R',
  'specs.project.create': '✓ ✓ ✓ ·',
  'specs.work': '✓ ✓ ✓ ·',
  'specs.manage': '✓ ✓ · ·',
  'specs.search': '✓ ✓ ✓ ✓',
  'automations.pause': '✓ ✓ · ·',
  'wiki.manage': '✓ ✓ · ·',
  'wiki.edit': '✓ ✓ ✓ ·',
  'data.manage': '✓ ✓ · ·',
  'data.ask': '✓ ✓ ✓ ·',
  'company_map.read': '✓ ✓ ✓ ✓',
  'company_map.write': '✓ ✓ ✓ ·',
  'company_map.approve': '✓ ✓ · ·',
  'skills.read': '✓ ✓ ✓ ✓',
  'skills.publish': '✓ ✓ ✓ ·',
  'skills.review': '✓ ✓ · ·',
  'skills.install': '✓ ✓ ✓ ✓',
  'studio.project.view': '✓ ✓ ✓ ✓',
  'studio.project.create': '✓ ✓ ✓ ·',
  'studio.package.edit': '✓ ✓ ✓ ·',
  'studio.entry.approve': '✓ ✓ · ·',
  'studio.release.approve': '✓ ✓ · ·',
  'studio.runtime.manage': '✓ ✓ · ·',
  'studio.git.manage': '✓ ✓ · ·',
  'studio.store.approve': '✓ ✓ · ·',
  'studio.store.give': '✓ · · ·',
  'review.approvals.unlock': '✓ · · ·',
  'studio.hosted.order': '✓ · · ·',
  'studio.skill.approve': '✓ ✓ · ·',
  'studio.project.share': '✓ ✓ ✓ ·',
  'studio.project.lock': '✓ ✓ ✓ ·',
  'studio.unit.manage': '✓ ✓ ✓ ·',
  'studio.people.manage': '✓ ✓ · ·',
  'security.read': '✓ ✓ ✓ ✓',
  'security.write': '✓ ✓ ✓ ·',
  'security.manage': '✓ ✓ · ·',
  'security.attack.agree': '✓ · · ·',
  'incidents.read': '✓ ✓ ✓ ✓',
  'incidents.write': '✓ ✓ ✓ ·',
  'incidents.manage': '✓ ✓ · ·',
  'specs.project.view': 'R R R R',
  'specs.project.manage': 'R R R R',
  'specs.project.delete': 'R R R R',
  'specs.members.manage': 'R R R R',
  'specs.repositories.manage': 'R R R R',
  'specs.spec.create': 'R R R R',
  'specs.spec.delete': 'R R R R',
  'specs.document.read': 'R R R R',
  'specs.document.edit': 'R R R R',
  'specs.document.suggest': 'R R R R',
  'specs.document.comment': 'R R R R',
  'specs.suggestion.decide': 'R R R R',
  'specs.comment.moderate': 'R R R R',
  'specs.phase.approve': 'R R R R',
  'specs.phase.reopen': 'R R R R',
  'specs.version.name': 'R R R R',
  'specs.version.restore': 'R R R R',
  'specs.workItem.write': 'R R R R',
  'specs.workItem.delete': 'R R R R',
  'specs.repo.export': 'R R R R',
  'specs.repo.import': 'R R R R',
  'knowledge.read': 'R R R R',
  'knowledge.manage': 'R R R R',
  'knowledge.decide': 'R R R R',
  'feedback.read': 'R R R R',
  'feedback.triage': 'R R R R',
  'feedback.submit': 'R R R R',
  'automations.read': 'R R R R',
  'automations.manage': 'R R R R',
  'tests.read': 'R R R R',
  'tests.comment': 'R R R R',
  'tests.write': 'R R R R',
  'tests.manage': 'R R R R',
  'releases.read': 'R R R R',
  'releases.write': 'R R R R',
  'releases.delete': 'R R R R',
}

describe('POLICY', () => {
  test('has a row for every action and nothing else', () => {
    expect(Object.keys(POLICY).sort()).toEqual([...ACTIONS].sort())
    expect(Object.keys(MATRIX).sort()).toEqual([...ACTIONS].sort())
  })

  for (const action of ACTIONS) {
    const cells = MATRIX[action].split(' ')
    for (const [i, role] of ORG_ROLES.entries()) {
      const want = cells[i] === '✓'
      test(`${role} ${want ? 'may' : 'may not'} ${action}${cells[i] === 'R' ? ' without a resource grant' : ''}`, () => {
        expect(roleAllows(role, action)).toBe(want)
      })
    }
  }

  test("'resource' marks exactly the resource-only actions", () => {
    expect((Object.keys(POLICY) as Action[]).filter((a) => POLICY[a] === 'resource').sort()).toEqual([...RESOURCE_ONLY_ACTION_NAMES].sort())
  })

  test('roles are nested: each role has every action of the role below it', () => {
    const order: OrgRole[] = ['viewer', 'editor', 'admin', 'owner']
    for (let i = 1; i < order.length; i++) {
      const lower = new Set(actionsOfRole(order[i - 1] as OrgRole))
      const higher = new Set(actionsOfRole(order[i] as OrgRole))
      for (const a of lower) expect(higher.has(a)).toBe(true)
    }
  })

  test('actionsOfRole is sorted and only the ✓ cells', () => {
    for (const [i, role] of ORG_ROLES.entries()) {
      const want = ACTIONS.filter((a) => MATRIX[a].split(' ')[i] === '✓').sort()
      expect(actionsOfRole(role)).toEqual(want)
    }
  })

  test('isAction accepts the actions only', () => {
    for (const a of ACTIONS) expect(isAction(a)).toBe(true)
    for (const v of ['', 'org', 'org.READ', 'org.read ', 'workspace.*', null, undefined, 3, {}]) expect(isAction(v)).toBe(false)
  })
})
