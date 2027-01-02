/**
 * Two people take the same thing away in the same moment. Whoever is second has what they wanted, so the page goes on as after their own
 * press, and does not say "This was not found". Every request that takes something away passes by `unlessGone`, or stands here with what
 * its page does instead.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { PlatformApiError, ROUTES } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'

const SPECS = join(import.meta.dir, '..')

const AS_THE_FIRST = 'the service answers the second as it answered the first'
const ITS_OWN = 'its page does the same in words of its own'
const NOBODY_PRESSED = 'nobody waits for it: the page clears up after itself'
const OWN: Readonly<Record<string, string>> = {
  'agent/chat/ShareChatDialog.tsx: specs.agentChats.unshare': ITS_OWN,
  'agent/chat/store.ts: specs.agentChats.deleteAttachment': ITS_OWN,
  'agent/chat/store.ts: specs.agentChats.removeQueued': 'a question that was asked by now is not taken back, and that is said',
  'approvals/ApprovalsSettings.tsx: specs.approvalTemplates.delete': ITS_OWN,
  'comments/CommentsPanel.tsx: specs.comments.delete': AS_THE_FIRST,
  'components/ItemActions.tsx: specs.projectDocs.delete': ITS_OWN,
  'components/ItemActions.tsx: specs.specs.delete': ITS_OWN,
  'contents/useChangingTree.ts: specs.contents.deleteFolder': ITS_OWN,
  'controls/ProofFields.tsx: specs.controlProofs.delete': NOBODY_PRESSED,
  'cutover/PlanView.tsx: specs.cutover.dropProposal': AS_THE_FIRST,
  'database/upload.ts: specs.codeImports.delete': NOBODY_PRESSED,
  'deputies/DeputiesBlock.tsx: specs.deputies.end': AS_THE_FIRST,
  'editor/attachments/image-uploads.ts: specs.attachments.delete': NOBODY_PRESSED,
  'feature-rules/RuleCertainty.tsx: specs.featureRules.unconfirm': AS_THE_FIRST,
  'features/FeatureDialogs.tsx: specs.projectDocs.delete': ITS_OWN,
  'feedback/FeedbackItemPage.tsx: specs.themeQuotes.delete': ITS_OWN,
  'feedback/FeedbackLinks.tsx: specs.feedbackLinks.delete': ITS_OWN,
  'feedback/ForgetSender.tsx: specs.feedback.forgetSender': AS_THE_FIRST,
  'feedback/connect/ConnectPage.tsx: specs.feedbackSenders.removeSecret': AS_THE_FIRST,
  'feedback/connect/OtherWays.tsx: specs.feedbackMail.remove': AS_THE_FIRST,
  'feedback/desk/ThemePane.tsx: specs.themeQuotes.delete': ITS_OWN,
  'feedback/desk/use-theme-live.ts: specs.themes.holdMessage': AS_THE_FIRST,
  'feedback/desk/use-theme-live.ts: specs.themes.notLive': AS_THE_FIRST,
  'home/UnfinishedCopy.tsx: specs.projects.keepCopy': 'it keeps a project: one that was deleted is not kept, and that is said',
  'items/ItemAttachments.tsx: specs.attachments.delete': NOBODY_PRESSED,
  'items/ItemSharedChats.tsx: specs.agentChats.unshare': ITS_OWN,
  'items/StatusesSettings.tsx: specs.workItemStatuses.reset': AS_THE_FIRST,
  'knowledge/FilePictures.tsx: specs.knowledge.pictures.forget': AS_THE_FIRST,
  'knowledge/MailAddress.tsx: specs.knowledgeMail.remove': AS_THE_FIRST,
  'knowledge/adding/line.ts: specs.knowledge.delete': ITS_OWN,
  'migration/RehearsalsSection.tsx: specs.rehearsals.delete': ITS_OWN,
  'new-repository/CreationSteps.tsx: specs.repositoryCreations.cancel': ITS_OWN,
  'old-system/loose-files.ts: specs.knowledge.folders.delete': NOBODY_PRESSED,
  'open-points/OpenPointPage.tsx: specs.openPoints.unlink': AS_THE_FIRST,
  'overlaps/AgreeDialog.tsx: specs.overlaps.withdraw': AS_THE_FIRST,
  'parity/closing/ClosingView.tsx: specs.closing.dropProposal': AS_THE_FIRST,
  'past-versions/PastVersions.tsx: specs.pastVersions.remove': AS_THE_FIRST,
  'past-versions/TakeOverDialog.tsx: specs.pastVersions.remove': AS_THE_FIRST,
  'programmes/ProgrammePage.tsx: specs.programmes.removeProject': ITS_OWN,
  'publishing/SpecPublicationLine.tsx: specs.publication.stop': AS_THE_FIRST,
  'quality/QualityEntriesPage.tsx: specs.quality.reset': ITS_OWN,
  'signatures/SignReturn.tsx: specs.signing.cancel': NOBODY_PRESSED,
  'skills-library/LibrarySkillPage.tsx: skills.library.meUninstall': AS_THE_FIRST,
  'skills-library/LibrarySkillPage.tsx: skills.library.workspaceUninstall': AS_THE_FIRST,
  'skills/SkillDialogs.tsx: specs.skills.delete': ITS_OWN,
  'templates/RequirementCasesSettings.tsx: specs.orgRequirementCases.reset': AS_THE_FIRST,
  'templates/RequirementCasesSettings.tsx: specs.requirementCases.reset': AS_THE_FIRST,
  'templates/use-template.ts: specs.orgTemplates.reset': AS_THE_FIRST,
  'templates/use-template.ts: specs.templates.reset': AS_THE_FIRST,
  'tests/TestAccountsSettings.tsx: specs.testAccounts.deleteSecret': ITS_OWN,
  'tests/TestAccountsSettings.tsx: specs.testAccounts.revoke': AS_THE_FIRST,
  'tests/data/upload.ts: specs.testData.delete': NOBODY_PRESSED,
  'topics/TopicsPage.tsx: specs.topics.include': AS_THE_FIRST,
  'trackers/MappingPage.tsx: specs.trackers.removeMappingSet': ITS_OWN,
  'trackers/SyncPage.tsx: specs.trackerSending.stop': AS_THE_FIRST,
  'trackers/SyncPage.tsx: specs.trackerSync.removeWebhook': AS_THE_FIRST,
  'trackers/TrackerDialogs.tsx: specs.trackers.remove': ITS_OWN,
  'uploads/upload.ts: specs.codeImports.delete': NOBODY_PRESSED,
}

/** `DeleteForGood` has the `unlessGone` itself. */
const BY_DELETE_FOR_GOOD = /\sremove=\{\(\) => client\.$/

/** What goes for good with the work of several people: its dialog looks once more before it deletes (`components/last-look.tsx`). */
const FOR_GOOD = [
  'specs.aiTestSets.remove', 'specs.changeRequests.delete', 'specs.codeImports.delete', 'specs.controlLists.delete', 'specs.cutover.delete', 'specs.cutover.deleteStep',
  'specs.demandLists.delete', 'specs.drawings.delete', 'specs.lostPrograms.delete', 'specs.lostPrograms.deleteScreen', 'specs.oldSpecs.delete', 'specs.parity.delete',
  'specs.places.delete', 'specs.platform.upgrades.delete', 'specs.productMerges.delete', 'specs.programmeReleases.delete', 'specs.programmeWeeks.delete', 'specs.questionSets.delete',
  'specs.standards.remove', 'specs.testData.delete', 'specs.testRuns.delete', 'specs.workItems.delete',
]

const refused = (status: number, code: string) => Promise.reject(new PlatformApiError({ status, code, message: code } as never))

describe('unlessGone', () => {
  test('taken away, and taken away by somebody else already', async () => {
    expect(await unlessGone(Promise.resolve({ left: 2 }))).toEqual({ left: 2 })
    expect(await unlessGone(refused(404, 'not_found'))).toBeNull()
  })

  test('every other reason stays one', async () => {
    for (const [status, code] of [[403, 'forbidden'], [409, 'conflict'], [500, 'internal']] as const) await expect(unlessGone(refused(status, code))).rejects.toMatchObject({ code })
    await expect(unlessGone(Promise.reject(new TypeError('Failed to fetch')))).rejects.toBeInstanceOf(TypeError)
  })
})

test('every request that takes something away', async () => {
  const takes = new Set(Object.entries(ROUTES).filter(([, route]) => (route as { method: string }).method === 'DELETE').map(([id]) => id))
  const without: string[] = []
  const own = new Set<string>()
  for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: SPECS })) {
    if (file.includes('__tests__')) continue
    const text = await Bun.file(join(SPECS, file)).text()
    for (const call of text.matchAll(/\bcall\('([\w.]+)'/g)) {
      const id = call[1]!
      // the beginning of the statement, where the answer may be one of two requests: `unlessGone(a ? client.call(…) : client.call(…))`
      if (!takes.has(id) || /unlessGone\([^;]{0,260}$/.test(text.slice(0, call.index)) || BY_DELETE_FOR_GOOD.test(text.slice(0, call.index))) continue
      const place = `${file.replaceAll('\\', '/')}: ${id}`
      if (place in OWN) own.add(place)
      else without.push(place)
    }
  }
  expect(without.sort()).toEqual([])
  // and nothing stands here that is no longer so
  expect([...own].sort()).toEqual(Object.keys(OWN).sort())
})

test('what goes for good is looked at once more before it goes', async () => {
  const looked = new Set<string>()
  for await (const file of new Bun.Glob('**/*.tsx').scan({ cwd: SPECS })) {
    if (file.includes('__tests__')) continue
    const text = await Bun.file(join(SPECS, file)).text()
    for (const id of FOR_GOOD) if (text.includes(`call('${id}'`) && (/\buseLastLook\(/.test(text) ? /await look\(\)/ : /<Delete(?:ForGood|WeekDialog)\n/).test(text)) looked.add(id)
  }
  expect([...looked].sort()).toEqual(FOR_GOOD)
})
