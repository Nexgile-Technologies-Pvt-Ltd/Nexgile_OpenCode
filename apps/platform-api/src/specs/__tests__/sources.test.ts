/**
 * Rules of the specs module's sources (SPC-01 acceptance): no endpoint reads or writes the file system, and every
 * permission decision goes through PLT-04's `authorize()` (each route declares its action, and the project actions
 * come from the resolvers of authz.ts); no other file reads the matrix or calls `decide()` itself.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { AGENT_JOB_KINDS, SPECS_AGENT_CHAT_ROUTES, SPECS_AGENT_JOB_ROUTES, SPECS_APPROVAL_ROUTES, SPECS_APPROVAL_TEMPLATE_ROUTES, SPECS_ATTACHMENT_ROUTES, SPECS_CHECKS_ROUTES, SPECS_COLLAB_ROUTES, SPECS_COMMENTS_ROUTES, SPECS_CODE_IMPORT_ROUTES, SPECS_CONTRACT_ROUTES, SPECS_DESIGN_DOCS_ROUTES, SPECS_DOCUMENT_FILE_ROUTES, SPECS_DRIFT_ROUTES, SPECS_FEATURE_ROUTES, SPECS_FEATURE_RULE_ROUTES, SPECS_FINDING_ROUTES, SPECS_HOME_ROUTES, SPECS_MIGRATION_ROUTES, SPECS_PAST_VERSION_ROUTES, SPECS_PROJECT_DOCS_ROUTES, SPECS_PRS_ROUTES, SPECS_QUALITY_ROUTES, SPECS_REPO_ROUTES, SPECS_PARITY_ROUTES, SPECS_REPOSITORY_TEMPLATE_ROUTES, SPECS_RETURNED_FILE_ROUTES, SPECS_ROUTES, SPECS_RULE_ID_ROUTES, SPECS_SHARE_ROUTES, SPECS_SKILLS_ROUTES, SPECS_SOURCES_ROUTES, SPECS_STANDARDS_ROUTES, SPECS_STATUS_PROPOSAL_ROUTES, SPECS_SUGGESTIONS_ROUTES, SPECS_TEMPLATE_ROUTES, SPECS_TERM_ROUTES, SPECS_URGENT_FIX_ROUTES, SPECS_VERSIONS_ROUTES, SPECS_VIEW_ROUTES, SPECS_WORK_ITEM_ROUTES, SPECS_WORKFLOW_ROUTES } from '@nexgile/platform-client'
import { isAction } from '../../authz/actions.ts'
import { isOrgAuthz } from '../../http/bind-routes.ts'
import { createDeps } from '../../http/deps.ts'
import { createLogger } from '../../observability/logger.ts'
import { testConfig } from '../../config.ts'
import { specsHandlers } from '../index.ts'

const DIR = join(import.meta.dir, '..')

/** The module's sources (tests excluded). */
function sources(dir = DIR): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__') out.push(...sources(path))
    } else if (name.endsWith('.ts')) out.push(path)
  }
  return out.sort()
}

const read = (path: string) => readFileSync(path, 'utf8')
const importsOf = (code: string) => [...code.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3])

describe('the specs module sources', () => {
  test('import no fs, node:fs or child_process (no endpoint touches the file system)', () => {
    const files = sources()
    expect(files.length).toBeGreaterThanOrEqual(10)
    const found = files.flatMap((f) => importsOf(read(f)).filter((s) => /^(node:)?(fs|fs\/promises|child_process)$/.test(s ?? '')).map((s) => `${relative(DIR, f)}: ${s}`))
    expect(found).toEqual([])
  })

  test('only authz.ts decides: no other file calls decide(), reads the role matrix, or uses PLT-04 policy directly', () => {
    const forbidden = [/\bdecide\s*\(/, /\bSPECS_MATRIX\b/, /\broleAllowsSpecs\s*\(/, /\bactionsOfSpecsRole\s*\(/, /\broleAllows\s*\(/, /authz\/policy\.ts/, /\.authorizer\b/]
    const found: string[] = []
    for (const f of sources()) {
      if (f.endsWith('authz.ts')) continue
      const code = read(f)
      for (const re of forbidden) if (re.test(code)) found.push(`${relative(DIR, f)}: ${re}`)
    }
    expect(found).toEqual([])
  })

  test('every specs route declares its action to authorize(): a project action on a spec resource, or an organisation action', () => {
    const deps = createDeps(testConfig(), createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} }))
    const handlers = specsHandlers(deps) as Record<string, { authz: unknown }>
    // every JSON route of SPC-01, SPC-02, SPC-04, SPC-05, SPC-06, SPC-07, SPC-08, SPC-09, SPC-10, SPC-11, SPC-12, SPC-13, SPC-17, SAG-01, SAG-06, DOC-5, DOC-1, IMP-3, IMP-5 and DSI-1 (the collaboration socket is a WebSocket route, with no handler here)
    const jsonRoutes = [
      ...Object.keys(SPECS_ROUTES),
      ...Object.keys(SPECS_COLLAB_ROUTES).filter((id) => id !== 'specs.collab.socket'),
      ...Object.keys(SPECS_SUGGESTIONS_ROUTES),
      ...Object.keys(SPECS_SOURCES_ROUTES),
      ...Object.keys(SPECS_COMMENTS_ROUTES),
      ...Object.keys(SPECS_CONTRACT_ROUTES),
      ...Object.keys(SPECS_PROJECT_DOCS_ROUTES),
      ...Object.keys(SPECS_DESIGN_DOCS_ROUTES),
      ...Object.keys(SPECS_SKILLS_ROUTES),
      ...Object.keys(SPECS_FEATURE_ROUTES),
      ...Object.keys(SPECS_FEATURE_RULE_ROUTES),
      ...Object.keys(SPECS_RULE_ID_ROUTES),
      ...Object.keys(SPECS_URGENT_FIX_ROUTES),
      ...Object.keys(SPECS_AGENT_JOB_ROUTES),
      ...Object.keys(SPECS_CHECKS_ROUTES),
      ...Object.keys(SPECS_APPROVAL_ROUTES),
      ...Object.keys(SPECS_WORK_ITEM_ROUTES),
      ...Object.keys(SPECS_VERSIONS_ROUTES),
      ...Object.keys(SPECS_REPO_ROUTES),
      ...Object.keys(SPECS_PRS_ROUTES),
      ...Object.keys(SPECS_VIEW_ROUTES),
      ...Object.keys(SPECS_STATUS_PROPOSAL_ROUTES),
      ...Object.keys(SPECS_DRIFT_ROUTES),
      ...Object.keys(SPECS_ATTACHMENT_ROUTES),
      ...Object.keys(SPECS_AGENT_CHAT_ROUTES),
      ...Object.keys(SPECS_TEMPLATE_ROUTES),
      ...Object.keys(SPECS_TERM_ROUTES),
      ...Object.keys(SPECS_DOCUMENT_FILE_ROUTES),
      ...Object.keys(SPECS_RETURNED_FILE_ROUTES),
      ...Object.keys(SPECS_SHARE_ROUTES),
      ...Object.keys(SPECS_MIGRATION_ROUTES),
      ...Object.keys(SPECS_APPROVAL_TEMPLATE_ROUTES),
      ...Object.keys(SPECS_FINDING_ROUTES),
      ...Object.keys(SPECS_STANDARDS_ROUTES),
      ...Object.keys(SPECS_QUALITY_ROUTES),
      ...Object.keys(SPECS_PAST_VERSION_ROUTES),
      ...Object.keys(SPECS_HOME_ROUTES),
      // GRN-1.3: a guided workflow's progress
      ...Object.keys(SPECS_WORKFLOW_ROUTES),
      // SCP-9: templates of repositories, and repositories started from them
      ...Object.keys(SPECS_REPOSITORY_TEMPLATE_ROUTES),
      ...Object.keys(SPECS_PARITY_ROUTES),
      // DBR-1.2: databases whose definitions were imported
      ...Object.keys(SPECS_CODE_IMPORT_ROUTES),
    ]
    expect(Object.keys(handlers).sort()).toEqual(jsonRoutes.sort())
    // Git on a runner signs in with a token for one workspace, which the handler reads: no person, so no action of one
    const forGit = ['specs.codeImports.git.fetch', 'specs.codeImports.git.refs']
    for (const id of forGit) expect(handlers[id]!.authz).toEqual({ public: expect.any(String) })
    const decl: string[] = []
    for (const [id, h] of Object.entries(handlers).filter(([id]) => !forGit.includes(id))) {
      expect(isOrgAuthz(h.authz)).toBe(true)
      const authz = h.authz as { action: string | ((i: unknown) => string); resource?: (i: unknown) => { type: string } }
      const params = { orgId: 'o', projectId: 'p', specId: 's', documentId: 'd', key: 'K', attachmentId: 'a', suggestionId: 'g', jobId: 'j', versionId: 'v', exportId: 'x', importId: 'i', proposalId: 'q', driftCheckId: 'c', chatId: 'h', messageId: 'm' }
      // SAG-08: the agent job create route's action depends on the job's kind
      const action = authz.action
      const actions = typeof action === 'function' ? [...new Set(AGENT_JOB_KINDS.map((kind) => action({ params, body: { kind } })))] : [action]
      for (const a of actions) expect(isAction(a)).toBe(true)
      const resource = authz.resource?.({ params })?.type ?? null
      decl.push(`${id} ${actions.join('|')} ${resource ?? '-'}`)
      if (actions.every((a) => a.startsWith('specs.') && a !== 'specs.project.create')) expect({ id, resource: resource?.startsWith('spec') }).toEqual({ id, resource: true })
      else expect({ id, resource }).toEqual({ id, resource: null })
    }
    expect(decl.sort()).toEqual(
      [
        'specs.activity.list specs.project.view spec_project',
        'specs.agentChats.apply specs.project.view spec_agent_chat',
        'specs.agentChats.attachment specs.project.view spec_agent_chat',
        'specs.agentChats.attachments specs.project.view spec_agent_chat',
        'specs.agentChats.cancel specs.project.view spec_agent_chat',
        'specs.agentChats.changes specs.project.view spec_agent_chat',
        'specs.agentChats.create specs.project.view spec_project',
        'specs.agentChats.createAttachment specs.project.view spec_agent_chat',
        'specs.agentChats.decideChanges specs.project.view spec_agent_chat',
        'specs.agentChats.delete specs.project.view spec_agent_chat',
        'specs.agentChats.deleteAttachment specs.project.view spec_agent_chat',
        'specs.agentChats.events specs.project.view spec_agent_chat',
        'specs.agentChats.export specs.project.view spec_agent_chat',
        'specs.agentChats.get specs.project.view spec_agent_chat',
        'specs.agentChats.itemShare specs.project.view spec_work_item',
        'specs.agentChats.itemShares specs.project.view spec_work_item',
        'specs.agentChats.list specs.project.view spec_project',
        'specs.agentChats.read specs.project.view spec_agent_chat',
        'specs.agentChats.readAttachment specs.project.view spec_agent_chat',
        'specs.agentChats.removeQueued specs.project.view spec_agent_chat',
        'specs.agentChats.send specs.project.view spec_agent_chat',
        'specs.agentChats.share specs.project.view spec_agent_chat',
        'specs.agentChats.shares specs.project.view spec_agent_chat',
        'specs.agentChats.unshare specs.project.view spec_work_item',
        'specs.agentChats.update specs.project.view spec_agent_chat',
        'specs.agentJobs.cancel specs.project.view spec_agent_job',
        'specs.agentJobs.create specs.document.edit|specs.document.suggest|specs.workItem.write spec_project',
        'specs.agentJobs.get specs.project.view spec_agent_job',
        'specs.agentJobs.list specs.project.view spec_project',
        'specs.agentJobs.readiness specs.project.view spec_project',
        'specs.agentModels.list specs.project.view spec_project',
        'specs.approvalDefault.get specs.document.read spec_project',
        'specs.approvalDefault.put specs.project.manage spec_project',
        'specs.approvalTemplates.create org.update -',
        'specs.approvalTemplates.delete org.update -',
        'specs.approvalTemplates.list org.read -',
        'specs.approvalTemplates.update org.update -',
        'specs.approvals.candidates specs.document.read spec',
        'specs.approvals.get specs.document.read spec',
        'specs.approvals.updatePolicy specs.document.read spec',
        'specs.archives.project specs.document.read spec_project',
        'specs.archives.spec specs.document.read spec',
        'specs.attachments.create specs.project.view spec_project',
        'specs.attachments.delete specs.project.view spec_attachment',
        'specs.attachments.html specs.document.read spec_attachment',
        'specs.attachments.info specs.document.read spec_attachment',
        'specs.attachments.listForItem specs.project.view spec_work_item',
        'specs.attachments.read specs.document.read spec_attachment',
        'specs.checks.get specs.document.read spec',
        'specs.collab.ticket specs.document.read spec_document_shared',
        'specs.drift.checks specs.project.view spec_project',
        'specs.drift.retry specs.project.manage spec_drift_check',
        'specs.drift.settings specs.project.view spec_project',
        'specs.drift.updateSettings specs.project.manage spec_project',
        'specs.comments.createThread specs.document.comment spec_document_shared',
        'specs.comments.delete specs.document.comment spec_comment',
        'specs.comments.edit specs.document.comment spec_comment',
        'specs.comments.listThreads specs.document.read spec_document_shared',
        'specs.comments.markRead specs.document.read spec_comment_thread',
        'specs.comments.reopen specs.document.comment spec_comment_thread',
        'specs.comments.reply specs.document.comment spec_comment_thread',
        'specs.comments.resolve specs.document.comment spec_comment_thread',
        'specs.document.checks specs.document.read spec_document',
        'specs.document.get specs.document.read spec_document_shared',
        'specs.document.markdown specs.document.read spec_document_shared',
        'specs.documentFiles.create specs.document.read spec_project',
        'specs.documentFiles.createForDocument specs.document.read spec_document_shared',
        'specs.documentFiles.download org.read -',
        'specs.documentFiles.get org.read -',
      'specs.downloads.combined specs.document.read spec_project',
        'specs.events.stream specs.document.read spec_project_events',
        'specs.exports.create specs.repo.export spec_project',
        'specs.features.changes specs.document.read spec_document',
        'specs.features.connected specs.document.read spec_document',
        'specs.features.move specs.document.edit spec_document',
        'specs.features.ofSpec specs.document.read spec',
        'specs.features.setForSpec specs.document.edit spec',
        'specs.features.tree specs.document.read spec_project',
        'specs.findings.addPerson specs.document.comment spec_security_finding',
        'specs.findings.get specs.project.view spec_security_finding',
        'specs.findings.list specs.project.view spec_project',
        'specs.findings.makeWorkItem specs.workItem.write spec_security_finding',
        'specs.findings.removePerson specs.document.comment spec_security_finding',
        'specs.findings.update specs.document.comment spec_security_finding',
        'specs.exports.get specs.project.view spec_export',
        'specs.featureRules.list specs.document.read spec_document',
        'specs.imports.apply specs.repo.import spec_import',
        'specs.imports.create specs.repo.import spec_project',
        'specs.imports.discard specs.repo.import spec_import',
        'specs.imports.get specs.document.read spec_import',
        'specs.members.list specs.project.view spec_project',
        'specs.members.put specs.members.manage spec_project',
        'specs.members.remove specs.members.manage spec_project',
        'specs.orgTemplates.get org.read -',
        'specs.orgTemplates.list org.read -',
        'specs.orgTemplates.put org.update -',
        'specs.orgTemplates.reset org.update -',
        'specs.phases.approve specs.document.read spec',
        'specs.phases.finish specs.document.read spec',
        'specs.phases.reopen specs.document.read spec',
        'specs.phases.requestReview specs.document.read spec',
        'specs.phases.sendBack specs.document.read spec',
        'specs.phases.withdrawApproval specs.document.read spec',
        'specs.projects.areaStep specs.document.edit spec_project',
        'specs.projects.create specs.project.create -',
        'specs.projects.delete specs.project.delete spec_project',
        'specs.projects.get specs.project.view spec_project',
        'specs.projects.getByKey specs.project.view spec_project_key',
        'specs.projects.home specs.project.view spec_project',
        'specs.projects.list org.read -',
        'specs.projects.listArchived org.read -',
        'specs.projects.copy specs.project.view spec_project',
        'specs.projects.copyRecord specs.project.view spec_project',
        'specs.projects.restore specs.project.delete spec_project_any',
        'specs.projects.settings specs.project.view spec_project',
        'specs.projects.update specs.project.manage spec_project',
        'specs.projects.updateSettings specs.project.manage spec_project',
        'specs.designCategories.create specs.project.manage spec_project',
        'specs.designCategories.delete specs.project.manage spec_design_category',
        'specs.designCategories.list specs.document.read spec_project',
        'specs.designCategories.update specs.project.manage spec_design_category',
        'specs.designDocs.backlinks specs.document.read spec_document',
        'specs.designDocs.check specs.document.read spec_document',
        'specs.designDocs.component specs.document.read spec_project',
        'specs.designDocs.components specs.document.read spec_project',
        'specs.designDocs.coverage specs.project.view spec_project',
        'specs.designDocs.coverageLeftOut specs.project.view spec_project',
        'specs.designDocs.elsewhere specs.document.suggest spec_project',
        'specs.codeImports.addVersion specs.repositories.manage spec_code_import',
        'specs.codeImports.compare specs.document.read spec_code_import',
        'specs.codeImports.comparison specs.document.read spec_code_import',
        'specs.codeImports.create specs.repositories.manage spec_project',
        'specs.codeImports.delete specs.repositories.manage spec_code_import',
        'specs.codeImports.file specs.document.read spec_code_import',
        'specs.codeImports.get specs.document.read spec_code_import',
        'specs.codeImports.list specs.project.view spec_project',
        'specs.codeImports.version specs.document.read spec_code_import',
        'specs.codeRules.get specs.project.view spec_project',
        'specs.codeRules.noteSeen specs.repositories.manage spec_project',
        'specs.codeRules.set specs.repositories.manage spec_project',
        'specs.designDocs.links specs.document.read spec_document',
        'specs.designDocs.list specs.document.read spec_project',
        'specs.designDocs.mentionedIn specs.document.read spec_project',
        'specs.designDocs.mentionTargets specs.document.read spec_project',
        'specs.designDocs.mentions specs.document.read spec_document',
        'specs.designDocs.paths specs.project.view spec_project',
        'specs.contracts.compare specs.document.read spec_document',
        'specs.contracts.create specs.document.edit spec',
        'specs.contracts.delete specs.document.read spec_document',
        'specs.contracts.list specs.document.read spec',
        'specs.contracts.ofProject specs.document.read spec_project',
        'specs.contracts.replace specs.document.read spec_document',
        'specs.contracts.update specs.document.read spec_document',
        'specs.projectDocs.create specs.spec.create spec_project',
        'specs.projectDocs.delete specs.spec.delete spec_document',
        'specs.projectDocs.list specs.document.read spec_project',
        'specs.projectDocs.starterSet specs.spec.create spec_project',
        'specs.projectDocs.update specs.document.edit spec_document',
        // IMP-5: urgent fixes, read by everyone on the project, written by who may edit work items
        'specs.urgentFixes.close specs.workItem.write spec_urgent_fix',
        'specs.urgentFixes.create specs.workItem.write spec_project',
        'specs.urgentFixes.draft specs.workItem.write spec_urgent_fix',
        'specs.urgentFixes.export specs.project.view spec_project',
        'specs.urgentFixes.get specs.project.view spec_urgent_fix',
        'specs.urgentFixes.list specs.project.view spec_project',
        'specs.urgentFixes.reopen specs.workItem.write spec_urgent_fix',
        'specs.urgentFixes.settings specs.project.manage spec_project',
        'specs.urgentFixes.update specs.workItem.write spec_urgent_fix',
        // SSK-1: an Editor deletes a skill (other project documents: an Admin)
        'specs.skills.addBuiltin specs.spec.create spec_project',
        // SSK-4: adding a library skill is as making any project document; publishing, Update, Merge and Keep mine an Editor's
        'specs.skills.addFromLibrary specs.spec.create spec_project',
        'specs.skills.builtinList specs.document.read spec_project',
        'specs.skills.delete specs.document.edit spec_document',
        'specs.skills.keepBuiltin specs.document.edit spec_document',
        'specs.skills.keepLibrary specs.document.edit spec_document',
        'specs.skills.libraryList specs.document.read spec_project',
        'specs.skills.list specs.document.read spec_project',
        'specs.skills.mergeLibrary specs.document.edit spec_document',
        'specs.skills.publish specs.document.edit spec_document',
        // EDT-8: the ratings per skill are an Admin's
        'specs.skills.ratings specs.project.manage spec_project',
        'specs.skills.updateBuiltin specs.document.edit spec_document',
        'specs.skills.updateFromLibrary specs.document.edit spec_document',
        // RPL-2: the rehearsals of a spec that moves data
        'specs.rehearsals.create specs.document.edit spec',
        'specs.rehearsals.delete specs.document.edit spec',
        'specs.rehearsals.list specs.document.read spec',
        'specs.repoStatus.get specs.document.read spec',
        'specs.repositories.connect specs.repositories.manage spec_project',
        'specs.repositories.disconnect specs.repositories.manage spec_project',
        'specs.repositories.list specs.project.view spec_project',
        'specs.repositories.rescan specs.repositories.manage spec_project',
        'specs.securityContacts.get specs.project.view spec_project',
        'specs.securityContacts.set specs.members.manage spec_project',
        'specs.returnedFiles.add specs.document.comment spec_document_shared',
        'specs.returnedFiles.read specs.document.comment spec_document_shared',
        'specs.ruleChanges.create specs.document.edit spec',
        'specs.ruleChanges.delete specs.document.edit spec',
        'specs.ruleChanges.list specs.document.read spec',
        'specs.ruleChanges.update specs.document.edit spec',
        'specs.ruleIds.create specs.document.suggest spec_document',
        'specs.shares.list specs.members.manage spec_document',
        'specs.shares.mine org.read -',
        'specs.shares.mineGet specs.document.read spec_document_shared',
        'specs.shares.put specs.members.manage spec_document',
        'specs.shares.remove specs.members.manage spec_document',
        'specs.specs.create specs.spec.create spec_project',
        'specs.specs.delete specs.spec.delete spec',
        'specs.specs.get specs.document.read spec',
        'specs.specs.getBySlug specs.document.read spec_project',
        'specs.specs.list specs.document.read spec_project',
        'specs.specs.restore specs.spec.delete spec',
        'specs.specs.update specs.document.edit spec',
        // TRC-1: adding and removing ask for `specs.document.edit` in the handler unless the source belongs to a waiting suggestion
        'specs.sources.create specs.document.suggest spec_document_shared',
        'specs.sources.list specs.document.read spec_document_shared',
        'specs.sources.remove specs.document.suggest spec_document_shared',
        'specs.sources.version specs.document.read spec_document_version',
        'specs.standards.add org.update -',
      'specs.standards.ask specs.document.edit spec_project',
      'specs.standards.check specs.document.comment spec_document',
      // whether the person owns the rule (decide), or may take the exception back (withdraw), is read with the row
      'specs.standards.decide org.read -',
      'specs.standards.design specs.document.read spec_document',
      'specs.standards.get org.read -',
      'specs.standards.overview org.read -',
      'specs.standards.project specs.project.view spec_project',
      'specs.standards.remove org.update -',
      'specs.standards.setKinds specs.project.manage spec_project',
      'specs.standards.settings org.update -',
      'specs.standards.update org.update -',
      'specs.standards.updateRule org.update -',
      'specs.standards.withdraw org.read -',
      'specs.statusProposals.accept specs.workItem.write spec_status_proposal',
        'specs.statusProposals.acceptAll specs.workItem.write spec_agent_job',
        'specs.statusProposals.list specs.project.view spec_agent_job',
        'specs.statusProposals.reject specs.workItem.write spec_status_proposal',
        'specs.suggestions.accept specs.suggestion.decide spec_suggestion',
        'specs.suggestions.create specs.document.suggest spec_document_shared',
        'specs.suggestions.decide specs.suggestion.decide spec_document',
        'specs.suggestions.get specs.document.read spec_suggestion',
        'specs.suggestions.list specs.document.read spec_document_shared',
        'specs.suggestions.pendingDocuments specs.project.view spec_project',
        'specs.suggestions.register specs.document.edit spec_document',
        'specs.suggestions.reject specs.suggestion.decide spec_suggestion',
        'specs.suggestions.withdraw specs.document.suggest spec_suggestion',
        'specs.templates.get specs.document.read spec_project',
        'specs.templates.list specs.document.read spec_project',
        'specs.templates.put specs.project.manage spec_project',
        'specs.templates.reset specs.project.manage spec_project',
        // JSY-5
        'specs.pastVersions.add specs.version.restore spec_document',
        'specs.pastVersions.confirm specs.version.restore spec_document',
        'specs.pastVersions.fromSource specs.version.restore spec_document',
        'specs.pastVersions.list specs.document.read spec_document_shared',
        'specs.pastVersions.read specs.version.restore spec_document',
        'specs.pastVersions.remove specs.version.restore spec_document',
        'specs.pastVersions.table specs.version.restore spec_project',
        // RPL-1
        'specs.parity.list specs.document.read spec_project',
        'specs.parity.create specs.document.edit spec_project',
        'specs.parity.get specs.document.read spec_project',
        'specs.parity.update specs.document.edit spec_project',
        'specs.parity.delete specs.project.manage spec_project',
        'specs.parity.items specs.document.read spec_project',
        'specs.parity.item specs.document.read spec_project',
        'specs.parity.pair specs.document.edit spec_project',
        'specs.parity.prove specs.document.edit spec_project',
        'specs.parity.decide specs.document.edit spec_project',
        'specs.parity.second specs.document.read spec_project',
        'specs.parity.export specs.document.read spec_project',
        // SCP-9
        'specs.repositoryTemplates.list repo.list -',
        'specs.repositoryTemplates.create git.installation.manage -',
        'specs.repositoryTemplates.update git.installation.manage -',
        'specs.repositoryTemplates.delete git.installation.manage -',
        'specs.repositoryTemplates.rule git.installation.manage -',
        'specs.repositoryCreations.list specs.repositories.manage spec_project',
        'specs.repositoryCreations.check specs.repositories.manage spec_project',
        'specs.repositoryCreations.create specs.repositories.manage spec_project',
        'specs.repositoryCreations.connect specs.repositories.manage spec_project',
        'specs.repositoryCreations.cancel specs.repositories.manage spec_project',
        // DSI-4
        'specs.terms.list specs.document.read spec_project',
        'specs.terms.create specs.document.edit spec_project',
        'specs.terms.update specs.document.edit spec_project',
        'specs.terms.delete specs.document.edit spec_project',
        'specs.terms.meanings specs.document.read spec_project',
        'specs.orgTerms.list org.read -',
        'specs.orgTerms.create org.update -',
        'specs.orgTerms.update org.update -',
        'specs.orgTerms.delete org.update -',
        // SCP-5: the organisation's questions about quality targets
        'specs.quality.list org.read -',
        'specs.quality.create org.update -',
        'specs.quality.put org.update -',
        'specs.quality.reset org.update -',
        'specs.traceability.get specs.document.read spec',
        'specs.versions.compare specs.document.read spec_document_shared',
        'specs.versions.restore specs.version.restore spec_document_version',
        'specs.versions.restoreTo specs.version.restore spec',
        'specs.versions.restoreToPreview specs.document.read spec',
        'specs.versions.create specs.version.name spec_document',
        'specs.versions.download specs.document.read spec_document_version',
        'specs.versions.get specs.document.read spec_document_version',
        'specs.versions.list specs.document.read spec_document_shared',
        'specs.versions.rename specs.version.name spec_document_version',
        'specs.versions.timeline specs.document.read spec_project',
        'specs.workItemStatuses.list specs.project.view spec_project',
        'specs.workItemStatuses.replace specs.project.manage spec_project',
        'specs.workItemStatuses.reset specs.project.manage spec_project',
        'specs.workItems.addDependency specs.workItem.write spec_work_item',
        'specs.workItems.addLink specs.workItem.write spec_work_item',
        'specs.workItems.cancel specs.workItem.write spec_work_item',
        'specs.workItems.comment specs.document.comment spec_work_item',
        'specs.workItems.comments specs.project.view spec_work_item',
        'specs.workItems.create specs.workItem.write spec_project',
        'specs.workItems.delete specs.workItem.delete spec_work_item',
        'specs.workItems.events specs.project.view spec_work_item',
        'specs.workItems.generate specs.workItem.write spec',
        'specs.workItems.get specs.project.view spec_work_item',
        'specs.workItems.list specs.project.view spec_project',
        'specs.workItems.pullRequests specs.project.view spec_work_item',
        'specs.workItems.removeDependency specs.workItem.write spec_work_item',
        'specs.workItems.removeLink specs.workItem.write spec_work_item',
        'specs.workItems.restore specs.workItem.write spec_work_item',
        'specs.workItems.update specs.workItem.write spec_work_item',
        'specs.workflows.get specs.project.view spec_project',
        'specs.wordTemplate.delete org.update -',
        'specs.wordTemplate.get org.read -',
        'specs.wordTemplate.put org.update -',
        'specs.writingStandard.get specs.document.read spec_project',
        'specs.writingStandard.put specs.project.manage spec_project',
        // WI-3: the context links of a work item, and the project items one can point at
        'specs.workItems.addContext specs.workItem.write spec_work_item',
        'specs.workItems.context specs.project.view spec_work_item',
        'specs.workItems.contextTargets specs.project.view spec_project',
        'specs.workItems.removeContext specs.workItem.write spec_work_item',
        // SPC-11: a saved view is checked in its handler (its owner; a shared one also the project's admins)
        'specs.workItems.bulk specs.workItem.write spec_project',
        'specs.workItems.export specs.project.view spec_project',
        'specs.workItems.groups specs.project.view spec_project',
        'specs.workItems.move specs.workItem.write spec_work_item',
        'specs.workItems.myWork org.read -',
        'specs.views.create specs.project.view spec_project',
        'specs.views.delete org.read -',
        'specs.views.list specs.project.view spec_project',
        'specs.views.myWorkCreate org.read -',
        'specs.views.myWorkList org.read -',
        'specs.views.update org.read -',
        'specs.phases.create specs.workItem.write spec_project',
        'specs.phases.delete specs.workItem.write spec_phase',
        'specs.phases.list specs.project.view spec_project',
        'specs.phases.update specs.workItem.write spec_phase',
      ].sort(),
    )
  })
})
