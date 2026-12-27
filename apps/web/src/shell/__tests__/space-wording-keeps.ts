/**
 * The sentences of en.json that read wrong in a personal space (ADR 0014) and have no wording for one, each with the
 * reason it needs none. A sentence reads wrong there when it says "organisation", when it is given the open space's
 * name (`{{org}}`, `{{orgName}}`, `{{organisation}}`: a personal space shows the word "Personal" for it, so the
 * sentence would say "Workspaces of Personal"), or when it speaks of teammates, other members or admins, which a
 * personal space does not have. `space-wording.test.tsx` fails for such a sentence that is neither here nor has a
 * `_personalSpace` variant in en.json, and for an entry here that no longer applies. That holds for every sentence:
 * the web app's own, and the shared app's (packages/app-ui), which a workspace page shows in the browser.
 *
 * Before adding a key, ask whether a person in their personal space can read the sentence. If they can, write its
 * `<key>_personalSpace` in en.json instead.
 */
export const KEEP_REASONS = {
  /** About organisations as such: creating one, the list of them, an invitation to one, or what an account shares with them. */
  organisations: 'It is about organisations as such, not about the space that is open.',
  /** Shown before the person is signed in, so before any space is open. */
  signedOut: 'It is shown before sign-in, where no space is open.',
  /**
   * About something a personal space never has (`PERSONAL_SPACE_BLOCKED_ACTIONS`, and one member who owns it): other
   * members, a role below owner, seats, single sign-on, a name of its own, and transferring, leaving, deleting or
   * restoring it by itself. The page or control that shows it is not in a personal space.
   */
  team: 'It needs other members, roles, seats, single sign-on or an action a personal space does not have.',
  /** It names some other organisation, not the open space. */
  otherSpace: 'It names another organisation, not the space that is open.',
  /** A term of another product. */
  thirdParty: "It is another product's own term.",
  /**
   * Shown by the desktop app only, which opens no space: a settings page the browser leaves out
   * (`HIDDEN_PAGE_METHODS` in apps/web/src/host/host-capabilities.ts), the step that opens a cloud workspace from the
   * desktop, the app's own updates, and the Enterprise page's words for a computer managed by MDM or Group Policy
   * (in a cloud workspace that page reads `cloud.enterprise.*`).
   */
  desktop: 'Only the desktop app shows it, and that opens no space.',
} as const

export type KeepReason = keyof typeof KEEP_REASONS

export const KEEPS_ORGANISATION_WORDING: Record<string, KeepReason> = {
  // The shared app, on the desktop only: the licence account's page, VS Code extensions, opening a cloud workspace,
  // the app's updates, and a computer's managed settings
  'settings.about.updateChannelManaged': 'desktop',
  'settings.account.cloud.blocked': 'desktop',
  'settings.account.cloud.cloudWorkspacesUnreadable': 'desktop',
  'settings.account.cloud.noOrganisations': 'desktop',
  'settings.account.cloud.organisations': 'desktop',
  'settings.account.organization': 'desktop',
  'settings.enterprise.managed.description': 'desktop',
  'settings.enterprise.managed.noneDesc': 'desktop',
  'settings.extensions.notAllowed': 'desktop',
  'settings.extensions.policy.allowed': 'desktop',
  'settings.extensions.policy.installDisabled': 'desktop',
  'settings.extensions.registry.byPolicy': 'desktop',
  'workspace.cloud.none': 'desktop',
  'workspace.cloud.organisation': 'desktop',
  'workspace.cloud.unreadable': 'desktop',
  'workspace.cloud.workspacesIn': 'desktop',

  // A step of an organisation's setup, handed to a colleague: a personal space has nobody to hand one to
  'web.notifications.email.setup.step_received.body_git': 'team',
  'web.notifications.email.setup.step_received.body_limits': 'team',
  'web.notifications.email.setup.step_received.body_sign_in': 'team',
  'web.notifications.email.setup.step_received.subject_git': 'team',
  'web.notifications.email.setup.step_received.subject_git_anonymous': 'team',
  'web.notifications.email.setup.step_received.subject_limits': 'team',
  'web.notifications.email.setup.step_received.subject_limits_anonymous': 'team',
  'web.notifications.email.setup.step_received.subject_sign_in': 'team',
  'web.notifications.email.setup.step_received.subject_sign_in_anonymous': 'team',
  'web.notifications.types.setup.step_received.description': 'team',
  'web.setupStep.asked': 'team',
  'web.setupStep.askedBy': 'team',
  'web.setupStep.only': 'team',
  'web.setupStep.signIn.done': 'team',

  // Cloud workspaces
  'cloud.agents.empty.descriptionNoCreate': 'team',
  'cloud.agents.ownerLeft': 'team',
  'cloud.errors.domainTaken': 'team',
  'cloud.errors.ssoRequired': 'team',
  'cloud.github.installError.already_attached': 'otherSpace',
  'cloud.github.team.access': 'team',
  'cloud.github.team.account': 'team',
  'cloud.github.team.hint': 'team',
  'cloud.github.team.title': 'team',
  'cloud.workspace.reason.owner_left': 'team',
  'cloud.workspace.startup.ownerLeft': 'team',

  // Studio: a role below owner, and a release's second approver (the page has its own sentence for a personal space)
  'studio.git.notConnected': 'team',
  'studio.home.approval.oneApprover': 'team',
  'studio.home.approval.personalSpace': 'organisations',
  'studio.home.emptyView': 'team',
  // The assistant: what a viewer is told
  'studio.assistant.notForRole': 'team',
  // The business map: what somebody below admin is told
  'studio.map.refused.no_right': 'team',
  'studio.map.start.waitingView_one': 'team',
  'studio.map.start.waitingView_other': 'team',
  // The connected Runtimes: what somebody below admin is told
  'studio.runtimes.emptyView': 'team',
  // The tests of a project: what somebody below admin is told, and a set whose owner has left
  'studio.tests.case.whoDecides': 'team',
  'studio.tests.refused.owner': 'team',
  'studio.tests.search.notLocked_one': 'team',
  'studio.tests.search.notLocked_other': 'team',
  'studio.tests.sets.noOwner': 'team',
  'studio.tests.untouched.withoutLocked': 'team',
  'studio.try.where.ask': 'team',
  // The releases of a project: what somebody below admin is told, and the second person that a personal space never has
  'studio.releases.ask.notForRole': 'team',
  'studio.releases.key.noneView': 'team',
  'studio.releases.need.person.alone': 'organisations',
  'studio.releases.need.person.missing': 'team',
  'studio.releases.need.place.none': 'team',
  'studio.releases.refused.cannotApprove': 'team',
  'studio.releases.review.not.role': 'team',
  'studio.releases.sign.notForRole': 'team',

  // Specs: a project's members and visibility (not shown in a personal space), and refusals by role
  'specs.approvals.templates.defaultReadOnly': 'team',
  'specs.automations.errors.runAsLeft': 'team',
  'specs.automations.org.adminsOnly': 'team',
  'specs.codeFolders.note.whoCan': 'team',
  // SGN-2: a personal space has no guests; a guest's own pages name the organisation that shared something with them
  'specs.guests.blocked.off': 'team',
  'specs.guests.blocked.sso': 'team',
  // SGN-7: nobody else to give a part of a project
  'specs.areas.errors.projectOpen': 'team',
  'specs.areas.open': 'team',
  'specs.areas.sees.hint': 'team',
  // SGN-9: nobody else to pass things on to
  'specs.handover.leaving': 'team',
  'specs.handover.stayed.notOrgAdmin': 'team',
  'specs.handover.stayed.roleTooLow': 'team',
  // SGN-8: nobody else to stand in
  'specs.deputies.errors.notAllowed': 'team',
  'specs.deputies.errors.roleMissing': 'team',
  'specs.deputies.titleOf': 'team',
  // SCP-6: only an organisation can have guests, so nobody outside a personal space is asked there
  'specs.questionSets.ask.outside': 'team',
  'specs.questionSets.people.email': 'team',
  'specs.questionSets.people.notYou': 'team',
  'specs.questionSets.people.outside': 'team',
  'specs.questionSets.people.outsideAt': 'team',
  'web.guest.invite.askedBy': 'otherSpace',
  'web.guest.invite.askedBySomeone': 'otherSpace',
  'web.guest.home.description': 'otherSpace',
  'web.guest.home.empty': 'otherSpace',
  'web.guest.home.link': 'otherSpace',
  'web.guest.invite.by': 'otherSpace',
  'web.guest.invite.bySomeone': 'otherSpace',
  'web.guest.invite.notAllowed': 'otherSpace',
  'specs.codeAreas.whoCan': 'team',
  'specs.codeOwners.whoCan': 'team',
  'specs.members.addTitle': 'team',
  'specs.members.descriptionProgrammeReadOnly': 'team',
  'specs.members.invite': 'team',
  'specs.members.noMatch': 'team',
  'specs.members.onlyViews': 'team',
  'specs.members.orgAdmin': 'team',
  'specs.members.orgViewer': 'team',
  'specs.members.peopleFailed': 'team',
  'specs.members.peopleLoading': 'team',
  'specs.members.personHint': 'team',
  'specs.members.removeDescription': 'team',
  'specs.members.truncated': 'team',
  'specs.project.errors.notOrgMember': 'team',
  'specs.project.form.visibilityOrganisation': 'team',
  'specs.project.form.visibilityOrganisationHint': 'team',
  'specs.project.form.visibilityPrivateHint': 'team',
  'specs.project.home.emptyAskAdmin': 'team',
  'specs.project.new.notAllowed': 'team',
  'specs.skillsLibrary.publish.forbidden': 'team',
  'specs.tests.bugs.errors.assigneeNotAWriter': 'team',
  'specs.tests.errors.testerNotAWriter': 'team',

  // The header, the account pages and the pages that create or join an organisation
  'web.a11y.organisations': 'organisations',
  // BRN-4: Git accounts is the person's own page, about each of their organisations that asks for a linked account
  'web.account.gitAccounts.intro': 'organisations',
  'web.account.gitAccounts.notLinked': 'organisations',
  'web.account.gitAccounts.unlinkBody': 'organisations',
  'web.account.name.hint': 'organisations',
  'web.apiTokens.error.ssoEnforced': 'team',
  'web.apiTokens.noOrganisation': 'organisations',
  'web.invite.missing': 'organisations',
  'web.invite.orgFull': 'organisations',
  'web.invite.signInHint': 'signedOut',
  'web.orgs.create.description': 'organisations',
  'web.orgs.create.limitReached': 'organisations',
  'web.orgs.create.limitReachedNoMax': 'organisations',
  'web.orgs.create.name': 'organisations',
  'web.orgs.create.submit': 'organisations',
  'web.orgs.create.title': 'organisations',
  'web.orgs.switcher.create': 'organisations',
  'web.orgs.switcher.heading': 'organisations',
  'web.privacy.crashReports.description': 'organisations',
  'web.privacy.delete.soleOwner': 'organisations',
  'web.settings.general.personal.onlyYou': 'organisations',
  'web.titles.newOrg': 'organisations',
  'web.welcome.createOrg': 'organisations',
  'web.welcome.org.description': 'organisations',
  'web.welcome.ssoNotAdded': 'organisations',

  // Before sign-in
  'web.browser.unsupported.report': 'signedOut',
  'web.signIn.company.again': 'signedOut',
  'web.signIn.error.seats_full': 'signedOut',
  'web.signIn.error.sso_unavailable': 'signedOut',
  'web.signIn.error.token_invalid': 'signedOut',
  'web.signIn.ssoRequired': 'signedOut',
  'web.signIn.workEmail.hint': 'signedOut',
  'web.signIn.workEmail.sso': 'signedOut',

  // Notifications a personal space never gets
  'web.notifications.types.invitation.received.description': 'organisations',
  'web.notifications.types.invitation.received.title': 'organisations',
  'web.notifications.types.member.joined.description': 'team',
  'web.notifications.types.org.deletion_scheduled.description': 'team',
  'web.notifications.types.org.deletion_scheduled.title': 'team',
  'web.notifications.types.skills.version.waits.description': 'team',
  'web.notifications.types.sso.break_glass_used.description': 'team',
  'web.notifications.types.sso.certificate_expiring.description': 'team',
  'web.notifications.types.sso.domain_lapsed.description': 'team',
  'web.notifications.types.workspace.transferred.description': 'team',

  // Emails
  'web.notifications.email.invitation.received.reason': 'organisations',
  'web.notifications.email.org.deletion_scheduled.action': 'team',
  'web.notifications.email.sso.break_glass_used.body': 'team',
  'web.notifications.email.workspace.transferred.body': 'team',
  'web.notifications.email.workspace.transferred.bodyNoName': 'team',

  // Restoring a deleted organisation
  'web.privacy.restore.action': 'team',
  'web.privacy.restore.description': 'team',
  'web.privacy.restore.gone': 'team',
  'web.privacy.restore.notAllowed': 'team',
  'web.privacy.restore.title': 'team',

  // Settings: members, roles, ownership, single sign-on
  'web.settings.activity.verb.memberLeft': 'team',
  'web.settings.activity.verb.orgTransferred': 'team',
  'web.settings.activity.verb.orgUpdated': 'team',
  'web.settings.ai.policiesReadOnly': 'team',
  'web.settings.ai.readOnly': 'team',
  'web.settings.connections.azureDevOps.addressHint': 'thirdParty',
  'web.settings.connections.azureDevOps.refused': 'thirdParty',
  'web.settings.connections.form.organisationKey': 'thirdParty',
  'web.settings.connections.githubIssues.addressHint': 'thirdParty',
  'web.settings.connections.githubIssues.addressInvalid': 'thirdParty',
  'web.settings.connections.githubIssues.addressUnknown': 'thirdParty',
  'web.settings.connections.githubIssues.policyBlocked': 'thirdParty',
  'web.settings.connections.githubIssues.refused': 'thirdParty',
  'web.settings.general.alreadyOwner': 'team',
  'web.settings.general.deleteAction': 'team',
  'web.settings.general.deleteDescription': 'team',
  'web.settings.general.deleteTitle': 'team',
  'web.settings.general.leaveAction': 'team',
  'web.settings.general.leaveTitle': 'team',
  'web.settings.general.transferDescription': 'team',
  'web.settings.git.askAdmin': 'team',
  // an Azure DevOps organisation (RPO-3), not the space
  'web.settings.git.azure.connectHelp': 'thirdParty',
  'web.settings.git.azure.organisation': 'thirdParty',
  'web.settings.git.azure.organisationMissing': 'thirdParty',
  'web.settings.git.azure.problem.accessLevel': 'thirdParty',
  'web.settings.git.azure.problem.noProject': 'thirdParty',
  'web.settings.git.azure.problem.notInOrganisation': 'thirdParty',
  'web.settings.git.azure.problem.notInTenant': 'thirdParty',
  'web.settings.git.azure.problem.organisationInvalid': 'thirdParty',
  'web.settings.git.azure.problem.organisationUnknown': 'thirdParty',
  'web.settings.git.azure.problem.tokenRefused': 'thirdParty',
  'web.settings.git.azure.removeUserLink': 'thirdParty',
  'web.settings.git.azure.replaceHelp': 'thirdParty',
  // BRN-4: the read-only words are for roles below admin; the owner of a personal space gets the switch
  'web.settings.git.personAccess.offReadOnly': 'team',
  'web.settings.git.personAccess.onReadOnly': 'team',
  'web.settings.git.type.azureDevOps': 'thirdParty',
  'web.settings.git.type.githubOrganization': 'thirdParty',
  'web.settings.members.description': 'team',
  'web.settings.members.lastOwner': 'team',
  'web.settings.members.removeDescription': 'team',
  'web.settings.members.seatsFull': 'team',
  'web.settings.members.seatsFullNoMax': 'team',
  'web.settings.workspaces.orgViewerOnly': 'team',
  'web.settings.workspaces.ownerIsMember': 'team',
  'web.settings.workspaces.transferDescription': 'team',
  'web.settings.workspaces.viewerOnlyHint': 'team',
  'web.sso.conflict.domain_limit': 'team',
  'web.sso.conflict.provider_limit': 'team',
  'web.sso.enforcement.confirmDescription': 'team',
  'web.sso.enforcement.description': 'team',
  'web.sso.testFailed.seats_full': 'team',

  // The open space's name inside a sentence, or its other people: what a personal space cannot be asked or told.
  // Cloud workspaces and the shared app
  'cloud.newWorkspace.askAdmin': 'team',
  'settings.account.cloud.description': 'desktop',
  'specs.workItems.desktop.signInDescription': 'desktop',

  // Specs: what a role below owner is told, a mention of someone else, and a view shared with other members
  'specs.agent.chat.proposal.testCaseUpdateNotAllowed': 'team',
  'specs.automations.editor.readOnly': 'team',
  'specs.automations.editor.readOnlyNew': 'team',
  'specs.automations.editor.webhookAdminOnly': 'team',
  'specs.automations.errors.riskySetting': 'team',
  'specs.comments.errors.mentionNotMember': 'team',
  'specs.knowledge.mail.whoChanges': 'team',
  // the customer's organisation at Microsoft
  'specs.knowledge.places.closed.rights': 'otherSpace',
  'specs.knowledge.sources.countedOther_one': 'team',
  'specs.knowledge.sources.countedOther_other': 'team',
  'specs.knowledge.sources.question.whoDecides': 'team',
  'specs.knowledge.labels.defaultReadOnly': 'team',
  'specs.knowledge.labels.errors.needsAdmin': 'team',
  'specs.knowledge.labels.locked': 'team',
  'specs.knowledge.labels.none': 'team',
  'specs.knowledge.trust.locked': 'team',
  'specs.knowledge.trust.refused': 'team',
  // SRC-8: with nobody else there, no source is shared with some projects, and nobody asks for one
  'specs.knowledge.asks.intro': 'team',
  'specs.knowledge.shared.ask.hint': 'team',
  'specs.knowledge.shared.ask.sent': 'team',
  'specs.knowledge.shared.introNone': 'team',
  'specs.knowledge.sharing.errors.changed': 'team',
  'specs.knowledge.sharing.errors.ofProject': 'team',
  'specs.knowledge.sharing.errors.ofScript': 'team',
  'specs.knowledge.sharing.everyone': 'team',
  'specs.knowledge.sharing.nobodyYet': 'team',
  'specs.knowledge.sharing.onlyHint': 'team',
  'specs.knowledge.sharing.row.everyone': 'team',
  'specs.knowledge.sharing.row.none': 'team',
  'web.notifications.email.specs.knowledge_source.asked.body': 'team',
  'specs.members.descriptionReadOnly': 'team',
  'specs.members.help.owner': 'team',
  'specs.skillsLibrary.errors.selfReviewNotAllowed': 'team',
  'specs.views.deleteShared': 'team',
  'specs.views.share': 'team',
  'specs.views.shareHint': 'team',

  // Specs, 19 December: what a role below owner is told (templates, the writing standard, statuses, test cases, web
  // search, unsharing a chat someone else shared), sharing a document with another member, and the Skills Library of
  // new organisations
  'specs.agent.chat.proposal.testCasesNotAllowed': 'team',
  'specs.connectAgent.skill.library': 'organisations',
  'specs.demands.errors.fileShared': 'team',
  'specs.knowledge.recordings.keep.offReadOnly': 'team',
  'specs.knowledge.recordings.keep.onReadOnly': 'team',
  'specs.knowledge.secretFiles.offReadOnly': 'team',
  'specs.knowledge.secretFiles.onReadOnly': 'team',
  'specs.personalData.policy.readOnly': 'team',
  'specs.project.templates.readOnly': 'team',
  'specs.project.templates.readOnlyOrg': 'team',
  'specs.project.writingStandard.readOnly': 'team',
  'specs.shares.dialog.description': 'team',
  'specs.shares.dialog.orgViewer': 'team',
  // DSI-4: a personal space has one person, who is its owner and may change every list
  'specs.terms.errors.owner': 'team',
  'specs.terms.readOnlyOrganisation': 'team',
  // SGN-5: a personal space has one person, who owns every project of it
  'specs.projectRequests.list.closed': 'team',
  'specs.projectRequests.settings.owners': 'team',
  'specs.projectRequests.settings.personHint': 'team',
  'specs.projectRequests.settings.readOnly': 'team',
  // IMP-5: a personal space has one person, who may change the date and the settings
  'specs.newCode.notices.readOnly': 'team',
  'specs.urgentFixes.edit.dateFixed': 'team',
  'specs.urgentFixes.settings.readOnly': 'team',
  'specs.workItems.sharedChats.errors.forbidden': 'team',
  'specs.workItems.statuses.readOnly': 'team',
  'web.settings.ai.pictures.offReadOnly': 'team',
  'web.settings.ai.pictures.onReadOnly': 'team',
  'web.settings.ai.webSearch.offReadOnly': 'team',
  'web.settings.ai.webSearch.onReadOnly': 'team',

  // Emails a personal space never gets: an invitation, a new member, its own deletion, single sign-on
  'web.notifications.email.invitation.received.body': 'organisations',
  'web.notifications.email.invitation.received.subject': 'organisations',
  'web.notifications.email.invitation.received.subject_anonymous': 'organisations',
  'web.notifications.email.member.joined.subject': 'team',
  'web.notifications.email.member.joined.subject_anonymous': 'team',
  'web.notifications.email.org.deletion_scheduled.body': 'team',
  'web.notifications.email.org.deletion_scheduled.subject': 'team',
  'web.notifications.email.roles.admin': 'team',
  'web.notifications.email.sso.break_glass_used.subject': 'team',
  'web.notifications.email.sso.certificate_expiring.body': 'team',
  'web.notifications.email.sso.certificate_expiring.subject': 'team',
  'web.notifications.email.sso.domain_lapsed.body': 'team',
  'web.notifications.email.sso.domain_lapsed.subject': 'team',

  // Creating or joining an organisation, and the name a person gives themselves
  'web.orgs.create.nameHint': 'organisations',
  'web.welcome.invitationHint': 'organisations',
  'web.welcome.you.description': 'organisations',

  // Settings: members, a role below owner, leaving, deleting or handing over the space, and a workspace whose owner left
  'web.privacy.export.bySomeoneElse': 'team',
  'web.privacy.export.notAllowed': 'team',
  // RPO-15: read by editors and viewers of a project, who may not say which repositories are forks
  'specs.forks.noneReader': 'team',
  // SCP-9: read by members and project admins who may not change the templates, or who may use a template
  'specs.newRepository.errors.templateForAdmins': 'team',
  'specs.newRepository.none': 'team',
  'specs.newRepository.noneForYou': 'team',
  'web.settings.git.templates.emptyRead': 'team',
  'web.settings.git.templates.usersOrgAdmins': 'team',
  'web.settings.general.deleteConfirmTitle': 'team',
  'web.settings.general.leaveConfirm': 'team',
  'web.settings.general.readOnly': 'team',
  'web.settings.general.transferConfirm': 'team',
  'web.settings.general.transferred': 'team',
  'web.settings.invitations.caption': 'team',
  'web.settings.members.caption': 'team',
  'web.home.welcome.invited': 'team',
  'web.home.welcome.invitedBy': 'team',
  'web.settings.members.inviteNotAllowed': 'team',
  'web.settings.network.readOnly': 'team',
  'web.settings.workspaces.transferNoOne': 'team',
  // SGN-2: a personal space has no guests; the emails to one name the organisation that shares, never the reader's space
  'specs.guests.errors.notAllowed': 'team',
  // IMP-6: every spec of a personal space is its owner's to see
  'specs.overlaps.hiddenHint': 'team',
  // RPL-1.2: nobody has to agree to a drop in a personal space
  'specs.parity.decide.anyAdmin': 'team',
  'specs.parity.decide.secondHint': 'team',
  'specs.parity.detail.waitsFor': 'team',
  'specs.parity.detail.waitsForAdmin': 'team',
  // RPL-9: the owner of a personal space closes the system, and its later dates ask no role
  'specs.closing.close.who': 'team',
  'specs.closing.role.admin': 'team',
  'web.notifications.types.guest.document_added.description': 'team',
  'web.notifications.types.guest.invitation_received.description': 'team',
  'web.notifications.types.guest.questions.description': 'team',
  'web.notifications.email.guest.questions.reason': 'otherSpace',
  'web.notifications.email.guest.questions.reminder.subject_anonymous_one': 'otherSpace',
  'web.notifications.email.guest.questions.reminder.subject_anonymous_other': 'otherSpace',
  'web.notifications.email.guest.questions.sent.subject_anonymous_one': 'otherSpace',
  'web.notifications.email.guest.questions.sent.subject_anonymous_other': 'otherSpace',
  'web.notifications.email.guest.document_added.body_approver_one': 'otherSpace',
  'web.notifications.email.guest.document_added.body_approver_other': 'otherSpace',
  'web.notifications.email.guest.document_added.body_commenter_one': 'otherSpace',
  'web.notifications.email.guest.document_added.body_commenter_other': 'otherSpace',
  'web.notifications.email.guest.document_added.body_viewer_one': 'otherSpace',
  'web.notifications.email.guest.document_added.body_viewer_other': 'otherSpace',
  'web.notifications.email.guest.document_added.subject_anonymous_one': 'otherSpace',
  'web.notifications.email.guest.document_added.subject_anonymous_other': 'otherSpace',
  'web.notifications.email.guest.invitation_received.body_approver': 'otherSpace',
  'web.notifications.email.guest.invitation_received.body_commenter': 'otherSpace',
  'web.notifications.email.guest.invitation_received.body_viewer': 'otherSpace',
  'web.notifications.email.guest.invitation_received.subject_anonymous': 'otherSpace',
  'web.notifications.email.guest.invitation_received.subject_project_anonymous': 'otherSpace',
  'web.notifications.email.layout.reason_guest': 'otherSpace',
  // SGN-10: a guest of a whole project, and a member with a last day: a personal space has neither
  'specs.guests.invite.givesProjectHint': 'team',
  'specs.guests.project.mine': 'otherSpace',
  'specs.project.repositories.whoManages': 'team',
  'web.settings.guests.agentHint': 'team',
  'web.notifications.types.guest.project_added.description': 'team',
  'web.notifications.email.guest.invitation_received.body_project_commenter': 'otherSpace',
  'web.notifications.email.guest.invitation_received.body_project_editor': 'otherSpace',
  'web.notifications.email.guest.invitation_received.body_project_viewer': 'otherSpace',
  'web.notifications.email.guest.project_added.body_commenter': 'otherSpace',
  'web.notifications.email.guest.project_added.body_editor': 'otherSpace',
  'web.notifications.email.guest.project_added.body_viewer': 'otherSpace',
  'web.notifications.email.guest.project_added.subject_anonymous': 'otherSpace',
  'web.notifications.email.member.access_ending.body': 'team',
  'web.notifications.email.member.access_ending.subject': 'team',
  'web.notifications.email.member.access_ending.subject_anonymous': 'team',
  // a version of a skill waits for somebody else's review
  'web.notifications.email.skills.version.waits.body': 'team',
  // TRC-9: how many of the others may read a file: in a personal space there is nobody else
  'specs.restricted.says.organisation_one': 'team',
  'specs.restricted.says.organisation_other': 'team',
  // who may not connect code or places reads whom to ask; the owner of a personal space may
  'specs.start.code.ask': 'team',
  'specs.start.code.notHere': 'team',
  'specs.start.documents.askPlaces': 'team',
  // shown to who may not connect a Git account, and in a personal space everybody may
  'cloud.start.code.noneAsk': 'team',
  // asking to be let in is about a company's organisation: nobody can ask to join a personal space
  'web.notifications.email.join_request.accepted.action': 'organisations',
  'web.notifications.email.join_request.accepted.body': 'organisations',
  'web.notifications.email.join_request.accepted.subject': 'organisations',
  'web.notifications.email.join_request.made.subject': 'team',
  'web.notifications.email.join_request.made.subject_anonymous': 'team',
  'web.notifications.types.join_request.accepted.description': 'organisations',
}
