/**
 * FND-08: the owners of the locale keys (../prefixes.ts).
 */
import { describe, expect, it } from "bun:test";
import enMessages from "../locales/en.json";
import {
  DESKTOP_LEAF_KEYS,
  DYNAMIC_KEYS,
  ownerOfKey,
  REJECTED_SPECS_GROUPS,
  SHARED_SPECS_KEYS,
  SPECS_GROUPS,
  TOP_LEVEL_PREFIXES,
} from "../prefixes";
import { setupI18n } from "../setupI18n";
import { expectKnownErrorCode } from "./helpers";

const en = enMessages as Record<string, string>;
const keys = Object.keys(en);
const topLevel = new Set(keys.map((k) => k.split(".")[0]!));

/** The 43 second-level names under `specs.` before the Specs product (main at cc05c931). */
const DESKTOP_SPECS_NAMES = [
  "analyze", "bugfixCheck", "create", "createFailed", "delete", "deleteFailed", "deleted",
  "descriptionLabel", "descriptionPlaceholderBug", "descriptionPlaceholderFeature", "designLevel",
  "doc", "docMissing", "documents", "ears", "empty", "emptyDescription", "emptyDescriptionAt",
  "emptyNoFolder", "flow", "folder", "loadFailed", "nameLabel", "namePlaceholderBug",
  "namePlaceholderFeature", "newSpec", "newSpecDescription", "notFound", "openFailed",
  "openInEditor", "prompt", "properties", "review", "reviewFailed", "reviewTooltip", "selectSpec",
  "sync", "taskProgress", "taskProgressLong", "tasks", "title", "type", "workflow",
];

/** The Specs-product groups of the binding layout and the SPC, SAG and HND epics. */
const SPECS_PRODUCT_GROUPS = [
  "collab", "workItems", "review",
  "project", "members", "editor", "suggestions", "comments", "versions", "approvals",
  "productDocs", "designDocs", "views", "prs", "repo", "search",
  "agent", "knowledge", "skillsLibrary", "automations", "feedback", "drift", "codeIndex",
  "connectAgent", "cloudRun", "mcp",
];

describe("prefix registry", () => {
  it("every key in en.json has an owner", () => {
    const unowned = keys.filter((key) => ownerOfKey(key) === undefined);
    expect(unowned).toEqual([]);
  });

  it("registers every top-level prefix of en.json, plus web and cloud", () => {
    const missing = [...topLevel].filter((p) => !Object.hasOwn(TOP_LEVEL_PREFIXES, p));
    expect(missing).toEqual([]);
    expect(TOP_LEVEL_PREFIXES.web).toBe("web");
    expect(TOP_LEVEL_PREFIXES.cloud).toBe("cloud");
    // 131 prefixes on main at cc05c931, plus web and cloud.
    expect(Object.keys(TOP_LEVEL_PREFIXES).length).toBeGreaterThanOrEqual(133);
  });

  it("gives the existing prefixes the owners of the generation rule", () => {
    expect(TOP_LEVEL_PREFIXES.tray).toBe("desktop");
    for (const shared of ["common", "settings", "chat", "menu", "specs", "projectIcon"]) {
      expect(TOP_LEVEL_PREFIXES[shared]).toBe("shared");
    }
    const owners = new Set(Object.values(TOP_LEVEL_PREFIXES));
    expect([...owners].sort()).toEqual(["cloud", "desktop", "shared", "studio", "web"]);
  });

  it("lists the 43 existing specs names: 42 desktop, review for the Specs product", () => {
    expect(DESKTOP_SPECS_NAMES).toHaveLength(43);
    // Every specs name in en.json is one of these or a Specs-product group.
    const names = new Set(keys.filter((k) => k.startsWith("specs.")).map((k) => k.split(".")[1]!));
    const other = [...names].filter((n) => !DESKTOP_SPECS_NAMES.includes(n) && SPECS_GROUPS[n] !== "specs");
    expect(other).toEqual([]);
    for (const name of DESKTOP_SPECS_NAMES) {
      expect(SPECS_GROUPS[name]).toBe(name === "review" ? "specs" : "desktop");
    }
    expect(Object.values(SPECS_GROUPS).filter((o) => o === "desktop")).toHaveLength(42);
  });

  it("lists the new Specs-product groups, and not items", () => {
    for (const group of SPECS_PRODUCT_GROUPS) expect(SPECS_GROUPS[group]).toBe("specs");
    // Groups added after FND-08 belong to the Specs product; the desktop ones stay the 42.
    const desktop = Object.keys(SPECS_GROUPS).filter((g) => SPECS_GROUPS[g] === "desktop");
    expect(desktop.sort()).toEqual(DESKTOP_SPECS_NAMES.filter((n) => n !== "review").sort());
    expect(Object.values(SPECS_GROUPS).every((o) => o === "desktop" || o === "specs")).toBe(true);
    expect(Object.hasOwn(SPECS_GROUPS, "items")).toBe(false);
    expect(REJECTED_SPECS_GROUPS).toEqual({ items: "workItems" });
  });

  it("keeps specs.review desktop-owned while keys below it belong to the Specs product", () => {
    expect(DESKTOP_LEAF_KEYS).toEqual(["specs.review"]);
    expect(en["specs.review"]).toBe("Review");
    expect(ownerOfKey("specs.review")).toBe("desktop");
    expect(ownerOfKey("specs.review.requested")).toBe("specs");
  });

  it("answers the owner of any key", () => {
    expect(ownerOfKey("web.signIn.title")).toBe("web");
    expect(ownerOfKey("cloud.tasks.empty")).toBe("cloud");
    expect(ownerOfKey("specs.workItems.title")).toBe("specs");
    expect(ownerOfKey("studio.home.title")).toBe("studio");
    expect(ownerOfKey("specs.tasks.title")).toBe("desktop");
    expect(ownerOfKey("specs.create")).toBe("desktop");
    expect(ownerOfKey("tray.noRunningSessions")).toBe("desktop");
    expect(ownerOfKey("common.cancel")).toBe("shared");
    expect(ownerOfKey("specs.items.title")).toBeUndefined();
    expect(ownerOfKey("specs.unknownGroup.x")).toBeUndefined();
    expect(ownerOfKey("specs")).toBeUndefined();
    expect(ownerOfKey("nonsense.key")).toBeUndefined();
    expect(ownerOfKey("toString.x")).toBeUndefined();
    expect(ownerOfKey("specs.constructor.x")).toBeUndefined();
    expect(ownerOfKey("")).toBeUndefined();
  });

  it("shares only SPC-16's flow, design level and type labels; the dynamic keys are PLT-12's notification titles and emails, WEB-15's scope areas, categories and unsubscribe questions, PLT-18's test sign-in failures, how far a colleague is with a step of the setup, SPC-08's EARS pattern words, RPL-2's findings, DSI-1's contract findings, changes and views, SCP-1's columns, SRC-3's types of files, SCP-7.2's file for the auditor, DBR-10's steps and columns, SCP-10's findings, STU-7's sentences and words, what a program looks at in a judge, ONT-6's words of the business map, STU-6's kinds of files, STU-9's findings and refusals of a table, the variants of a table (STP-2), what Studio's documents and facts say was done and by whom, the menus of the document's toolbar, LIV-2's sums of what the agent did, TIM-1's card of longer work, DFT-3's sides of a difference, the buttons of the direct Cowork chat, the file of all agents of Studio (LIB-1), what is deleted together and why it stays (KNW-2), the content rules of a company (SAF-1), and what was not right about an answer (DAT-6), and the limits of a unit (BLD-10), what stands beside a chat that is tried (TLK-1), the try of a connection with a real account (SWI-2), the report of a long run (WHL-5), what becomes of a file that is being added with many others (EAS-4), how an answer out of documents was found (KNW-6), and the files about the findings of agents and the test of a message about them (EVA-8), what stands above the audit log (SEE-6), the better texts for tools (TOL-3), what was measured with every part on (RDY-2), and the words about a database that a chat can ask (WIS-4) and an answer that is kept (WIS-5), what an agent of Studio may read on the web, the file of the checks of public code (SCN-7), the texts that are data (EVR-5), what the numbers of the benefit mean (CTL-11), and the words of the attack tests (SCN-6)", () => {
    expect(SHARED_SPECS_KEYS).toEqual([
      "specs.designLevel.highLevel",
      "specs.designLevel.lowLevel",
      "specs.flow.bugfix",
      "specs.flow.designFirst",
      "specs.flow.quick",
      "specs.flow.requirementsFirst",
      "specs.type.bugfix",
      "specs.type.feature",
    ]);
    // Each one is a desktop key that exists, so the web shows the desktop's words
    for (const key of SHARED_SPECS_KEYS) {
      expect(ownerOfKey(key)).toBe("desktop");
      expect(typeof (enMessages as Record<string, unknown>)[key]).toBe("string");
    }
    expect(DYNAMIC_KEYS).toEqual({
      "builtIn.*": "packages/shared/src/i18n/built-in.ts",
      "cloud.cowork.direct.*": "apps/web/src/cloud/agents/DirectChatHeader.tsx",
      "companyMap.ask.example.*": "apps/web/src/company-map/ask/ask-words.ts",
      "companyMap.ask.step.*": "apps/web/src/company-map/ask/ask-words.ts",
      "companyMap.ask.waits.*": "apps/web/src/company-map/ask/AskPage.tsx",
      "companyMap.ask.why.*": "apps/web/src/company-map/ask/ask-words.ts",
      "companyMap.example.ask.*": "apps/web/src/company-map/example/ExampleAsk.tsx",
      "companyMap.first.*": "apps/web/src/company-map/FirstSteps.tsx",
      "companyMap.goBack.becomes.*": "apps/web/src/company-map/versions/BackDialog.tsx",
      "companyMap.goBack.refused.*": "apps/web/src/company-map/versions/BackDialog.tsx",
      "companyMap.graph.beside.*": "apps/web/src/company-map/graph/Beside.tsx",
      "companyMap.graph.edit.act.*": "apps/web/src/company-map/graph/edit/BoxMenu.tsx",
      "companyMap.graph.edit.choice.*": "apps/web/src/company-map/graph/edit/Effects.tsx",
      "companyMap.graph.edit.clash.*": "apps/web/src/company-map/graph/edit/CompareDialog.tsx",
      "companyMap.graph.edit.effect.*": "apps/web/src/company-map/graph/edit/Effects.tsx",
      "companyMap.graph.edit.join.no.*": "apps/web/src/company-map/graph/edit/JoinDialog.tsx",
      "companyMap.graph.edit.link.no.*": "apps/web/src/company-map/graph/edit/LinkDialog.tsx",
      "companyMap.graph.edit.meanwhile.*": "apps/web/src/company-map/graph/edit/Changes.tsx",
      "companyMap.graph.edit.pick.*": "apps/web/src/company-map/graph/edit/use-editing.tsx",
      "companyMap.graph.edit.saved.*": "apps/web/src/company-map/graph/edit/Changes.tsx",
      "companyMap.graph.edit.split.*": "apps/web/src/company-map/graph/edit/SplitDialog.tsx",
      "companyMap.graph.edit.uses.of.*": "apps/web/src/company-map/graph/edit/Changes.tsx",
      "companyMap.graph.edit.why.*": "apps/web/src/company-map/graph/edit/Effects.tsx",
      "companyMap.graph.legend.*": "apps/web/src/company-map/graph/GraphView.tsx",
      "companyMap.keys.*": "apps/web/src/company-map/KeyTable.tsx",
      "companyMap.kind.*": "apps/web/src/company-map/graph/words.ts",
      "companyMap.kinds.*": "apps/web/src/company-map/FiltersBar.tsx",
      "companyMap.match.kept.paused.*": "apps/web/src/company-map/matches/MatchParts.tsx",
      "companyMap.match.nearly.*": "apps/web/src/company-map/matches/match-words.ts",
      "companyMap.match.number.*": "apps/web/src/company-map/matches/MatchParts.tsx",
      "companyMap.match.of.*": "apps/web/src/company-map/matches/match-words.ts",
      "companyMap.match.pairs.*": "apps/web/src/company-map/matches/MatchPairs.tsx",
      "companyMap.match.refused.*": "apps/web/src/company-map/matches/MatchParts.tsx",
      "companyMap.match.step.*": "apps/web/src/company-map/matches/match-words.ts",
      "companyMap.match.why.*": "apps/web/src/company-map/matches/match-words.ts",
      "companyMap.match.write.*": "apps/web/src/company-map/matches/MatchFields.tsx",
      "companyMap.model.already.before.*": "apps/web/src/company-map/drafts/CompareStep.tsx",
      "companyMap.model.already.then.*": "apps/web/src/company-map/drafts/CompareStep.tsx",
      "companyMap.model.choose.*": "apps/web/src/company-map/drafts/CompareStep.tsx",
      "companyMap.model.count.*": "apps/web/src/company-map/drafts/CompareStep.tsx",
      "companyMap.model.field.*": "apps/web/src/company-map/drafts/CompareStep.tsx",
      "companyMap.model.format.*": "apps/web/src/company-map/drafts/model-words.ts",
      "companyMap.model.from.*": "apps/web/src/company-map/drafts/FilesStep.tsx",
      "companyMap.model.instead.*": "apps/web/src/company-map/drafts/model-words.ts",
      "companyMap.model.many.*": "apps/web/src/company-map/drafts/model-words.ts",
      "companyMap.model.name.*": "apps/web/src/company-map/drafts/FilesStep.tsx",
      "companyMap.model.notTried.*": "apps/web/src/company-map/drafts/model-words.ts",
      "companyMap.model.note.*": "apps/web/src/company-map/drafts/model-words.ts",
      "companyMap.model.part.*": "apps/web/src/company-map/drafts/model-words.ts",
      "companyMap.model.reading.*": "apps/web/src/company-map/drafts/FilesStep.tsx",
      "companyMap.model.refused.*": "apps/web/src/company-map/drafts/model-words.ts",
      "companyMap.model.rest.*": "apps/web/src/company-map/drafts/CompareStep.tsx",
      "companyMap.model.which.*": "apps/web/src/company-map/drafts/FilesStep.tsx",
      "companyMap.model.why.*": "apps/web/src/company-map/drafts/model-words.ts",
      "companyMap.plain.link.*": "apps/web/src/company-map/plain.ts",
      "companyMap.quality.came.*": "apps/web/src/company-map/quality/known.ts",
      "companyMap.quality.column.*": "apps/web/src/company-map/quality/QuestionsCard.tsx",
      "companyMap.quality.ended.*": "apps/web/src/company-map/quality/QualityPage.tsx",
      "companyMap.quality.kind.*": "apps/web/src/company-map/quality/QuestionDialog.tsx",
      "companyMap.quality.only.*": "apps/web/src/company-map/quality/QuestionsCard.tsx",
      "companyMap.quality.rest.*": "apps/web/src/company-map/quality/QualityPage.tsx",
      "companyMap.quality.verdict.*": "apps/web/src/company-map/quality/QuestionsCard.tsx",
      "companyMap.quality.why.*": "apps/web/src/company-map/quality/known.ts",
      "companyMap.risk.*": "apps/web/src/company-map/EntryCard.tsx",
      "companyMap.sources.column.*": "apps/web/src/company-map/sources/SourceList.tsx",
      "companyMap.sources.found.how.*": "apps/web/src/company-map/sources/FoundCard.tsx",
      "companyMap.sources.seenBy.*": "apps/web/src/company-map/sources/OneSource.tsx",
      "companyMap.sources.way.*": "apps/web/src/company-map/sources/words.ts",
      "companyMap.sources.ways.cowork.*": "apps/web/src/company-map/sources/OneSource.tsx",
      "companyMap.sources.ways.runtime.*": "apps/web/src/company-map/sources/OneSource.tsx",
      "companyMap.state.*": "apps/web/src/company-map/graph/words.ts",
      "companyMap.uses.*": "apps/web/src/company-map/versions/Uses.tsx",
      "companyMap.values.*": "apps/web/src/company-map/versions/Values.tsx",
      "companyMap.versions.became.*": "apps/web/src/company-map/versions/ChangedEntry.tsx",
      "companyMap.versions.made.*": "apps/web/src/company-map/versions/words.ts",
      "companyMap.versions.means.*": "apps/web/src/company-map/versions/ChangedEntry.tsx",
      "companyMap.versions.total.*": "apps/web/src/company-map/versions/VersionsPage.tsx",
      "companyMap.why.*": "apps/web/src/company-map/EntryCard.tsx",
      "companyMap.write.about.*": "apps/web/src/company-map/write/NewEntry.tsx",
      "companyMap.write.call.*": "apps/web/src/company-map/write/EntryForm.tsx",
      "companyMap.write.link.*": "apps/web/src/company-map/write/LinkFields.tsx",
      "companyMap.write.titleHint.*": "apps/web/src/company-map/write/EntryForm.tsx",
      "specs.editor.toolbar.*": "apps/web/src/specs/editor/DocumentActions.tsx",
      "specs.agent.chat.progress.sum.*": "apps/web/src/specs/agent/chat/progress.ts",
      "specs.agent.chat.helpers.*": "apps/web/src/specs/agent/chat/helpers.ts",
      "specs.agent.chat.work.*": "apps/web/src/specs/agent/chat/work.ts",
      "web.notifications.types.*": "apps/platform-api/src/notifications/catalogue.ts",
      "web.notifications.email.*": "apps/platform-api/src/notifications/email/templates/index.ts",
      "web.apiTokens.areas.*": "apps/web/src/account/tokens/CreateTokenDialog.tsx",
      "web.notifications.categories.*": "apps/web/src/account/NotificationPreferencesTab.tsx",
      "web.notifications.unsubscribe.question.*": "apps/web/src/notifications/unsubscribe.ts",
      "web.data.fields.*": "apps/web/src/cloud/data/ConnectDialog.tsx",
      "web.data.hints.*": "apps/web/src/cloud/data/ConnectDialog.tsx",
      "web.data.ways.*": "apps/web/src/cloud/data/ConnectDialog.tsx",
      "web.data.wrong.*": "apps/web/src/cloud/data/words.ts",
      "web.data.reason.*": "apps/web/src/cloud/data/words.ts",
      "web.data.shown.*": "apps/web/src/cloud/data/words.ts",
      "web.data.hidden.only.*": "apps/web/src/cloud/data/words.ts",
      "web.data.check.step.*": "apps/web/src/cloud/data/CheckCard.tsx",
      "web.data.check.answer.*": "apps/web/src/cloud/data/CheckCard.tsx",
      "web.data.seen.part.*": "apps/web/src/cloud/data/SeenCard.tsx",
      "web.data.tables.state.*": "apps/web/src/cloud/data/SeenCard.tsx",
      "web.data.limits.field.*": "apps/web/src/cloud/data/LimitsCard.tsx",
      "web.data.people.of.*": "apps/web/src/cloud/data/PeopleCard.tsx",
      "web.data.people.hint.*": "apps/web/src/cloud/data/PeopleCard.tsx",
      "web.data.record.state.*": "apps/web/src/cloud/data/RecordCard.tsx",
      // WIS-5: an answer that is kept, its schedule and the notes on tables
      "web.data.clock.away.*": "apps/web/src/cloud/data/ScheduleDialog.tsx",
      "web.data.clock.every.*": "apps/web/src/cloud/data/ScheduleDialog.tsx",
      "web.data.clock.run.*": "apps/web/src/cloud/data/kept.ts",
      "web.data.clock.run.left_out.*": "apps/web/src/cloud/data/kept.ts",
      "web.data.clock.state.*": "apps/web/src/cloud/data/kept.ts",
      "web.data.clock.stopped.*": "apps/web/src/cloud/data/KeptPage.tsx",
      "web.data.full.*": "apps/web/src/cloud/data/kept.ts",
      "web.data.kept.*": "apps/web/src/cloud/data/kept.ts",
      "web.data.no.*": "apps/web/src/cloud/data/kept.ts",
      "web.data.facts.rowsBy.*": "apps/web/src/cloud/data/parts.tsx",
      "web.data.facts.rightsOf.*": "apps/web/src/cloud/data/parts.tsx",
      "web.data.calls.field.*": "apps/web/src/cloud/data/CallsCard.tsx",
      "web.data.known.wrong.*": "apps/web/src/cloud/data/KnownCard.tsx",
      "web.data.mine.refused.*": "apps/web/src/cloud/data/OwnAccountCard.tsx",
      "web.data.rows.*": "apps/web/src/cloud/data/RowsCard.tsx",
      "web.data.rows.by.*": "apps/web/src/cloud/data/RowsCard.tsx",
      "web.data.rows.hint.*": "apps/web/src/cloud/data/RowsCard.tsx",
      "web.data.rows.not.*": "apps/web/src/cloud/data/RowsCard.tsx",
      "web.data.rows.refused.*": "apps/web/src/cloud/data/RowsCard.tsx",
      "web.data.rows.dialog.*": "apps/web/src/cloud/data/WhoseRowsDialog.tsx",
      "web.data.rows.dialog.ownHint.*": "apps/web/src/cloud/data/WhoseRowsDialog.tsx",
      "web.data.try.*": "apps/web/src/cloud/data/TryCard.tsx",
      "web.data.notes.of.*": "apps/web/src/cloud/data/NotesCard.tsx",
      "web.data.notes.said.*": "apps/web/src/cloud/data/NotesCard.tsx",
      "web.data.page.choice.*": "apps/web/src/cloud/data/KeptPage.tsx",
      "web.data.page.opens.*": "apps/web/src/cloud/data/KeptPage.tsx",
      "web.security.confidence.*": "apps/platform-api/src/security/findings/csv.ts",
      "web.security.file.columns.*": "apps/platform-api/src/security/findings/csv.ts",
      "web.security.area.*": "apps/web/src/cloud/security/words.ts",
      "web.security.write.*": "apps/web/src/cloud/security/FileDialogs.tsx",
      "web.security.batch.by.*": "apps/web/src/cloud/security/group-words.ts",
      "web.roles.right.*": "apps/web/src/roles/RightsTable.tsx",
      "web.groups.uses.*": "apps/web/src/groups/GroupCard.tsx",
      "web.settings.people.file.*": "apps/platform-api/src/modules/orgs/people/file.ts",
      "web.settings.people.way.*": "apps/platform-api/src/modules/orgs/people/file.ts",
      "web.settings.messages.personal.*": "apps/web/src/settings/pages/message-rules/model.ts",
      "web.settings.people.change.*": "apps/web/src/settings/pages/people/words.ts",
      "web.settings.people.does.*": "apps/web/src/settings/pages/people/words.ts",
      "web.settings.people.kept.*": "apps/web/src/settings/pages/people/words.ts",
      "web.settings.people.leaves.*": "apps/web/src/settings/pages/people/words.ts",
      "web.settings.people.rule.*": "apps/web/src/settings/pages/people/words.ts",
      "web.settings.people.things.*": "apps/web/src/settings/pages/people/words.ts",
      "web.settings.people.line.*": "apps/web/src/settings/pages/people/PersonCard.tsx",
      "web.settings.ai.maker.answer.*": "apps/web/src/settings/MakerFacts.tsx",
      "web.settings.ai.maker.can.*": "apps/web/src/settings/MakerFacts.tsx",
      "web.settings.ai.maker.learning.*": "apps/web/src/settings/MakerFacts.tsx",
      "web.settings.ai.maker.limit.*": "apps/web/src/settings/MakerFacts.tsx",
      "web.settings.ai.maker.place.*": "apps/web/src/settings/MakerFacts.tsx",
      "web.settings.ai.maker.thinks.*": "apps/web/src/settings/MakerFacts.tsx",
      "web.settings.audit.kind.*": "apps/web/src/settings/pages/audit-overview/words.ts",
      "web.settings.audit.target.*": "apps/web/src/settings/pages/audit-overview/words.ts",
      "web.settings.audit.look.*": "apps/web/src/settings/pages/audit-overview/words.ts",
      "web.settings.audit.seal.*": "apps/web/src/settings/pages/audit-overview/words.ts",
      "web.settings.audit.overview.*": "apps/web/src/settings/pages/audit-overview/words.ts",
      "web.settings.environments.failure.*": "apps/web/src/settings/pages/environments-model.ts",
      "web.settings.environments.gives.*": "apps/web/src/settings/pages/EnvironmentBuild.tsx",
      "web.settings.environments.note.*": "apps/web/src/settings/pages/environments-model.ts",
      "web.settings.environments.state.*": "apps/web/src/settings/pages/environments-model.ts",
      "web.security.kind.*": "apps/platform-api/src/security/findings/csv.ts",
      "web.security.severity.*": "apps/platform-api/src/security/findings/csv.ts",
      "web.security.source.*": "apps/platform-api/src/security/findings/csv.ts",
      "web.security.state.*": "apps/platform-api/src/security/findings/csv.ts",
      "web.sso.testFailed.*": "apps/web/src/settings/pages/sso-model.ts",
      "web.setup.handed.*": "apps/web/src/home/setup-steps.ts",
      "web.notifications.inbox.automationPaused.*": "apps/web/src/notifications/catalogue.ts",
      "web.notifications.inbox.findings.*": "apps/web/src/notifications/catalogue.ts",
      "web.notifications.inbox.stepDone.*": "apps/web/src/notifications/catalogue.ts",
      "web.notifications.inbox.stepEnds.*": "apps/web/src/notifications/catalogue.ts",
      "web.notifications.inbox.taskFull.*": "apps/web/src/notifications/catalogue.ts",
      "web.notifications.inbox.taskOff.*": "apps/web/src/notifications/catalogue.ts",
      "web.publicCode.file.*": "apps/platform-api/src/security/public-code/csv.ts",
      "web.push.*": "apps/platform-api/src/notifications/push/words.ts",
      "web.notifications.push.kinds.*": "apps/web/src/account/push/KindsCard.tsx",
      "web.notifications.push.quiet.*": "apps/web/src/account/push/QuietCard.tsx",
      "web.notifications.push.shows.*": "apps/web/src/account/push/QuietCard.tsx",
      "web.notifications.push.devices.*": "apps/web/src/account/push/DevicesCard.tsx",
      "web.notifications.push.install.*": "apps/web/src/account/push/InstallCard.tsx",
      "specs.contracts.add.*": "apps/web/src/specs/contracts/ContractDialogs.tsx",
      "specs.contracts.changes.*": "apps/web/src/specs/contracts/model.ts",
      "specs.contracts.problems.*": "packages/spec-model/src/contracts/findings.ts",
      "specs.contracts.read.in.*": "apps/web/src/specs/contracts/ContractReading.tsx",
      "specs.demands.export.columns.*": "apps/platform-api/src/specs/demands/export.ts",
      "specs.contracts.view.*": "apps/web/src/specs/contracts/ContractDocument.tsx",
      "specs.ai.checks.*": "packages/spec-model/src/checks.ts",
      "specs.differences.again.*": "apps/web/src/specs/differences/follows.ts",
      "specs.differences.answers.change.*": "apps/web/src/specs/differences/DifferenceView.tsx",
      "specs.differences.askedNext.*": "apps/web/src/specs/differences/asked.ts",
      "specs.differences.askedToo.*": "apps/web/src/specs/differences/asked.ts",
      "specs.differences.changes.part.*": "apps/web/src/specs/differences/follows.ts",
      "specs.differences.chip.from.*": "apps/web/src/specs/differences/model.ts",
      "specs.differences.first.*": "apps/web/src/specs/differences/asked.ts",
      "specs.differences.given.*": "apps/web/src/specs/differences/asked.ts",
      "specs.differences.lookedAfter.hint.*": "apps/web/src/specs/differences/LooksAfterThis.tsx",
      "specs.differences.lost.*": "apps/web/src/specs/differences/DifferenceView.tsx",
      "specs.differences.side.*": "apps/web/src/specs/differences/model.ts",
      "specs.differences.sideAt.*": "apps/web/src/specs/differences/model.ts",
      "specs.differences.sides.silent.*": "apps/web/src/specs/differences/SideCards.tsx",
      "specs.goals.act.*": "apps/web/src/specs/goals/GoalRows.tsx",
      "specs.goals.said.*": "apps/web/src/specs/goals/GoalsPage.tsx",
      "specs.goals.work.act.*": "apps/web/src/specs/goals/GoalRows.tsx",
      "specs.goals.work.said.*": "apps/web/src/specs/goals/GoalsPage.tsx",
      "specs.knowledge.adding.counts.*": "apps/web/src/specs/knowledge/adding/AddingList.tsx",
      "specs.knowledge.adding.decide.how.*": "apps/web/src/specs/knowledge/adding/DecideForAllDialog.tsx",
      "specs.knowledge.adding.decide.what.*": "apps/web/src/specs/knowledge/adding/DecideForAllDialog.tsx",
      "specs.knowledge.adding.group.*": "apps/web/src/specs/knowledge/adding/AddingList.tsx",
      "specs.knowledge.adding.head.*": "apps/web/src/specs/knowledge/adding/entry-words.ts",
      "specs.knowledge.adding.heads.*": "apps/web/src/specs/knowledge/adding/AddingList.tsx",
      "specs.knowledge.adding.short.*": "apps/web/src/specs/knowledge/adding/entry-words.ts",
      "specs.knowledge.adding.state.*": "apps/web/src/specs/knowledge/adding/entry-words.ts",
      "specs.knowledge.adding.why.*": "apps/web/src/specs/knowledge/adding/entry-words.ts",
      "specs.knowledge.pages.counted.*": "apps/web/src/specs/knowledge/pages-model.ts",
      "specs.knowledge.pages.delete.refused.*": "apps/web/src/specs/knowledge/PageWindows.tsx",
      "specs.knowledge.places.types.*": "apps/web/src/specs/knowledge/filters-model.ts",
      "specs.lostPrograms.none.steps.*": "apps/web/src/specs/lost-programs/LostProgramsPage.tsx",
      "specs.lostPrograms.try.column.*": "apps/web/src/specs/lost-programs/parts.tsx",
      "specs.migration.checks.*": "packages/spec-model/src/checks.ts",
      "specs.productDocs.insertEars.description.*": "apps/web/src/specs/checks/InsertEarsMenu.tsx",
      "specs.productDocs.insertEars.field.*": "apps/web/src/specs/checks/InsertEarsMenu.tsx",
      "specs.controls.file.columns.*": "apps/platform-api/src/specs/controls/auditor-export.ts",
      "specs.controls.file.none.*": "apps/platform-api/src/specs/controls/auditor-export.ts",
      "specs.controls.file.parts.*": "apps/platform-api/src/specs/controls/auditor-export.ts",
      "specs.controls.result.*": "apps/platform-api/src/specs/controls/auditor-export.ts",
      "specs.variants.checks.*": "packages/spec-model/src/checks.ts",
      "web.attackTests.checks.*": "apps/web/src/cloud/attack-tests/words.ts",
      "web.attackTests.ownership.*": "apps/web/src/cloud/attack-tests/words.ts",
      "web.attackTests.proof.*": "apps/web/src/cloud/attack-tests/words.ts",
      "web.attackTests.reason.*": "apps/web/src/cloud/attack-tests/words.ts",
      "web.attackTests.refusal.*": "apps/web/src/cloud/attack-tests/words.ts",
      "web.attackTests.status.*": "apps/web/src/cloud/attack-tests/words.ts",
      "web.benefit.lines.*": "apps/web/src/benefit/LinesCard.tsx",
      "web.benefit.means.*": "apps/web/src/benefit/MeaningCard.tsx",
      "web.benefit.not.*": "apps/web/src/benefit/MeaningCard.tsx",
      "web.benefit.number.*": "apps/web/src/benefit/MeaningCard.tsx",
      "web.budgets.work.*": "apps/platform-api/src/notifications/email/templates/index.ts",
      "specs.recovery.report.*": "packages/spec-model/src/run-report-words.ts",
      "specs.recovery.work.*": "apps/web/src/specs/recovery/WritingBoard.tsx",
      "specs.tries.cost.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.costs.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.need.*": "apps/web/src/specs/connection-tries/TryPlacePage.tsx",
      "specs.tries.place.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.problem.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.seen.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.slow.*": "apps/web/src/specs/connection-tries/TryPlacePage.tsx",
      "specs.tries.step.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.stepState.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.system.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.there.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.why.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "specs.tries.wrong.*": "apps/web/src/specs/connection-tries/tries-model.ts",
      "studio.notes.colours.*": "apps/web/src/studio/notes/NotePanel.tsx",
      "studio.asFile.as.*": "apps/web/src/studio/as-file/SaveAsFileDialog.tsx",
      "studio.asFile.left.*": "apps/web/src/studio/as-file/TakeInFile.tsx",
      "studio.asFile.other.*": "apps/web/src/studio/as-file/taking.ts",
      "studio.asFile.refused.*": "apps/web/src/studio/as-file/taking.ts",
      "studio.asFile.bpmn.left.*": "apps/web/src/studio/as-file/taking.ts",
      "studio.asFile.bpmn.note.*": "apps/web/src/studio/as-file/taking.ts",
      "studio.asFile.bpmn.refused.*": "apps/web/src/studio/as-file/taking.ts",
      "studio.contentRules.at.*": "apps/web/src/studio/content-rules/parts.tsx",
      "studio.contentRules.beginning.of.*": "apps/web/src/studio/content-rules/BeginWith.tsx",
      "studio.contentRules.checks.away.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.checks.found.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.difference.column.*": "apps/web/src/studio/content-rules/Draft.tsx",
      "studio.contentRules.difference.field.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.difference.part.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.example.agent.*": "apps/web/src/studio/content-rules/Examples.tsx",
      "studio.contentRules.example.fault.*": "apps/web/src/studio/content-rules/try-words.ts",
      "studio.contentRules.example.then.*": "apps/web/src/studio/content-rules/try-words.ts",
      "studio.contentRules.fit.away.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.fit.several.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.fit.sure.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.fit.then.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.fit.why.*": "apps/web/src/studio/content-rules/fit-words.ts",
      "studio.contentRules.harm.*": "apps/web/src/studio/content-rules/Harmful.tsx",
      "studio.contentRules.harm.away.*": "apps/web/src/studio/content-rules/Harmful.tsx",
      "studio.contentRules.harm.choice.*": "apps/web/src/studio/content-rules/Harmful.tsx",
      "studio.contentRules.harm.level.*": "apps/web/src/studio/content-rules/Harmful.tsx",
      "studio.contentRules.harm.role.*": "apps/web/src/studio/content-rules/Harmful.tsx",
      "studio.contentRules.harm.rule.*": "apps/web/src/studio/content-rules/Harmful.tsx",
      "studio.contentRules.harm.says.*": "apps/web/src/studio/content-rules/Harmful.tsx",
      "studio.contentRules.hiddenAs.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.hiddenAs.date.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.hiddenAs.link.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.judged.away.*": "apps/web/src/studio/content-rules/AgainstStandards.tsx",
      "studio.contentRules.judged.cost.*": "apps/web/src/studio/content-rules/judged-words.ts",
      "studio.contentRules.judged.follow.*": "apps/web/src/studio/content-rules/judged-words.ts",
      "studio.contentRules.judged.most.*": "apps/web/src/studio/content-rules/AgainstStandards.tsx",
      "studio.contentRules.judged.most.unit.*": "apps/web/src/studio/content-rules/AgainstStandards.tsx",
      "studio.contentRules.judged.often.column.*": "apps/web/src/studio/content-rules/HowOften.tsx",
      "studio.contentRules.judged.often.problem.*": "apps/web/src/studio/content-rules/HowOften.tsx",
      "studio.contentRules.judged.often.verdict.*": "apps/web/src/studio/content-rules/HowOften.tsx",
      "studio.contentRules.judged.try.as.*": "apps/web/src/studio/content-rules/TryJudged.tsx",
      "studio.contentRules.judged.where.*": "apps/web/src/studio/content-rules/judged-words.ts",
      "studio.contentRules.judged.without.*": "apps/web/src/studio/content-rules/judged-words.ts",
      "studio.contentRules.judged.without.then.*": "apps/web/src/studio/content-rules/judged-words.ts",
      "studio.contentRules.kinds.choice.*": "apps/web/src/studio/content-rules/PersonalData.tsx",
      "studio.contentRules.kinds.column.*": "apps/web/src/studio/content-rules/PersonalData.tsx",
      "studio.contentRules.marks.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.marks.then.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.memory.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.papers.csv.*": "apps/platform-api/src/studio/content-rules/papers-archive.ts",
      "studio.contentRules.papers.evidence.*": "apps/platform-api/src/studio/content-rules/papers-archive.ts",
      "studio.contentRules.papers.filter.*": "apps/web/src/studio/content-rules/papers/PapersPage.tsx",
      "studio.contentRules.papers.part.*": "apps/web/src/studio/content-rules/papers/PapersPage.tsx",
      "studio.contentRules.papers.pdf.*": "apps/platform-api/src/studio/content-rules/papers-pdf.ts",
      "studio.contentRules.papers.point.*": "apps/platform-api/src/studio/content-rules/papers-archive.ts",
      "studio.contentRules.papers.readme.*": "apps/platform-api/src/studio/content-rules/papers-archive.ts",
      "studio.contentRules.papers.state.*": "apps/platform-api/src/studio/content-rules/papers-archive.ts",
      "studio.contentRules.papers.tab.*": "apps/web/src/studio/content-rules/papers/PapersPage.tsx",
      "studio.contentRules.runs.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.clouds.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.personal.*": "apps/web/src/studio/content-rules/PersonalPage.tsx",
      "studio.contentRules.personal.beside.language.*": "apps/web/src/studio/content-rules/BesideOurs.tsx",
      "studio.contentRules.personal.column.*": "apps/web/src/studio/content-rules/PersonalPage.tsx",
      "studio.contentRules.personal.example.*": "apps/web/src/studio/content-rules/PersonalPage.tsx",
      "studio.contentRules.personal.hidden.date.*": "apps/web/src/studio/content-rules/PersonalPage.tsx",
      "studio.contentRules.personal.hidden.link.*": "apps/web/src/studio/content-rules/PersonalPage.tsx",
      "studio.contentRules.models.*": "apps/web/src/studio/content-rules/Models.tsx",
      "studio.contentRules.where.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.notHeld.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.outside.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.reach.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.reach.problem.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.review.not.*": "apps/web/src/studio/content-rules/Draft.tsx",
      "studio.contentRules.sets.can.*": "packages/agent-spec/src/content-rules/sets/points.ts",
      "studio.contentRules.sets.exceptionOf.*": "apps/platform-api/src/studio/content-rules/period-json.ts",
      "studio.contentRules.sets.facts.*": "packages/agent-spec/src/content-rules/sets/fact-words.ts",
      "studio.contentRules.sets.laws.by.*": "apps/web/src/studio/content-rules/laws.ts",
      "studio.contentRules.sets.laws.tab.*": "apps/web/src/studio/content-rules/LawsPage.tsx",
      "studio.contentRules.sets.of.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.sets.period.*": "apps/platform-api/src/studio/content-rules/period-json.ts",
      "studio.contentRules.sets.period.csv.*": "apps/platform-api/src/studio/content-rules/period-files.ts",
      "studio.contentRules.sets.period.how.*": "apps/web/src/studio/content-rules/laws.ts",
      "studio.contentRules.sets.period.list.*": "apps/web/src/studio/content-rules/LawsPage.tsx",
      "studio.contentRules.sets.period.verdict.*": "apps/web/src/studio/content-rules/TimeReportPage.tsx",
      "studio.contentRules.sets.points.*": "packages/agent-spec/src/content-rules/sets/points.ts",
      "studio.contentRules.sets.proof.*": "apps/web/src/studio/content-rules/SetPage.tsx",
      "studio.contentRules.sets.proofState.*": "apps/web/src/studio/content-rules/SetPage.tsx",
      "studio.contentRules.sets.repair.*": "apps/web/src/studio/content-rules/RuleParts.tsx",
      "studio.contentRules.sets.report.*": "apps/web/src/studio/content-rules/SetPage.tsx",
      "studio.contentRules.sets.request.answer.*": "apps/web/src/studio/content-rules/TimeReportPage.tsx",
      "studio.contentRules.sets.request.what.*": "apps/web/src/studio/content-rules/TimeReportPage.tsx",
      "studio.contentRules.sets.says.*": "apps/web/src/studio/content-rules/SetPage.tsx",
      "studio.contentRules.sets.state.*": "apps/web/src/studio/content-rules/SetPage.tsx",
      "studio.contentRules.sets.time.*": "apps/web/src/studio/content-rules/TimeReportPage.tsx",
      "studio.contentRules.sets.time.save.*": "apps/web/src/studio/content-rules/TimeReportPage.tsx",
      "studio.contentRules.sets.time.tab.*": "apps/web/src/studio/content-rules/TimeReportPage.tsx",
      "studio.contentRules.sets.time.wrong.*": "apps/web/src/studio/content-rules/TimeReportPage.tsx",
      "studio.contentRules.sets.turn.*": "apps/web/src/studio/content-rules/Sets.tsx",
      "studio.contentRules.sets.why.*": "apps/web/src/studio/content-rules/SetPage.tsx",
      "studio.contentRules.signs.*": "apps/web/src/studio/content-rules/try-words.ts",
      "studio.contentRules.sources.then.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.summary.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.title.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.topics.then.*": "apps/web/src/studio/content-rules/words.ts",
      "studio.contentRules.try.at.*": "apps/web/src/studio/content-rules/TryRulesPage.tsx",
      "studio.contentRules.try.found.column.*": "apps/web/src/studio/content-rules/TriedText.tsx",
      "studio.contentRules.try.gap.*": "apps/web/src/studio/content-rules/try-words.ts",
      "studio.contentRules.try.runtime.lacks.*": "apps/web/src/studio/content-rules/AskRuntime.tsx",
      "studio.contentRules.try.says.*": "apps/web/src/studio/content-rules/try-words.ts",
      "studio.contentRules.talk.by.*": "apps/web/src/studio/content-rules/Fit.tsx",
      "studio.changes.notes.*": "apps/web/src/studio/changes/NoteLines.tsx",
      "studio.changes.count.*": "apps/web/src/studio/changes/values.ts",
      "studio.changes.inside.*": "apps/web/src/studio/changes/places.ts",
      "studio.changes.part.*": "apps/web/src/studio/changes/places.ts",
      "studio.map.service.file.*": "apps/web/src/studio/ontology/service/FromWhere.tsx",
      "studio.changes.say.*": "apps/web/src/studio/changes/sentences.ts",
      "studio.changes.unknown.*": "apps/web/src/studio/changes/sentences.ts",
      "studio.changes.word.*": "apps/web/src/studio/changes/values.ts",
      "studio.changes.value.listsAt.*": "apps/web/src/studio/changes/values.ts",
      "studio.canvas.computer.signIn.*": "apps/web/src/studio/canvas/facts.ts",
      "studio.canvas.what.write.*": "apps/web/src/studio/canvas/facts.ts",
      "studio.use.file.*": "apps/platform-api/src/studio/all-runtimes/use-file.ts",
      "studio.builders.file.*": "apps/platform-api/src/studio/builders/file.ts",
      "studio.use.payer.*": "apps/platform-api/src/studio/all-runtimes/use-file.ts",
      "studio.allRuntimes.csv.*": "apps/platform-api/src/studio/all-runtimes/csv.ts",
      "studio.allRuntimes.per.*": "apps/platform-api/src/studio/all-runtimes/csv.ts",
      "studio.allRuntimes.why.*": "apps/platform-api/src/studio/all-runtimes/csv.ts",
      "studio.runtimes.state.*": "apps/platform-api/src/studio/all-runtimes/csv.ts",
      "studio.registry.answer.*": "apps/platform-api/src/studio/registry/csv.ts",
      "studio.registry.can.*": "apps/platform-api/src/studio/registry/csv.ts",
      "studio.registry.csv.*": "apps/platform-api/src/studio/registry/csv.ts",
      "studio.registry.fieldBy.*": "apps/web/src/studio/agents/register/FieldsCard.tsx",
      "studio.registry.fieldColumn.*": "apps/web/src/studio/agents/register/FieldsCard.tsx",
      "studio.registry.fieldKind.*": "apps/web/src/studio/agents/register/FieldsCard.tsx",
      "studio.registry.file.row.*": "apps/web/src/studio/agents/register/FileDialog.tsx",
      "studio.registry.file.why.*": "apps/web/src/studio/agents/register/FileDialog.tsx",
      "studio.registry.kind.*": "apps/platform-api/src/studio/registry/csv.ts",
      "studio.registry.misfit.*": "apps/web/src/studio/agents/register/note-words.ts",
      "studio.registry.nobody": "apps/platform-api/src/studio/registry/csv.ts",
      "studio.registry.starts.*": "apps/platform-api/src/studio/registry/csv.ts",
      "studio.registry.state.*": "apps/platform-api/src/studio/registry/csv.ts",
      "studio.registry.unnamed": "apps/platform-api/src/studio/registry/csv.ts",
      "studio.registry.used.*": "apps/web/src/studio/agents/register/filter-words.ts",
      "studio.store.delete.*": "apps/web/src/studio/store/Decide.tsx",
      "studio.store.takeBack.*": "apps/web/src/studio/store/Decide.tsx",
      "studio.store.withdraw.*": "apps/web/src/studio/store/Decide.tsx",
      "studio.sentences.end.*": "apps/web/src/studio/sentences/words.ts",
      "studio.sentences.end.most.*": "apps/web/src/studio/sentences/words.ts",
      "studio.sentences.source.*": "apps/web/src/studio/sentences/words.ts",
      "studio.sentences.without.*": "apps/web/src/studio/sentences/words.ts",
      "studio.form.label.*": "apps/web/src/studio/form/labels.ts",
      "studio.form.way.*": "apps/web/src/studio/form/labels.ts",
      "studio.findings.audit.csv.*":
        "apps/platform-api/src/studio/improve/all/audit-view.ts",
      "studio.findings.report.csv.*":
        "apps/platform-api/src/studio/improve/all/report.ts",
      "studio.findings.chatTest.*":
        "apps/platform-api/src/studio/improve/all/chat-words.ts",
      "studio.form.choice.*": "apps/web/src/studio/form/labels.ts",
      "studio.form.nameForm.*": "apps/web/src/studio/form/FieldForm.tsx",
      "studio.edit.state.*": "apps/web/src/studio/edit/EditNotes.tsx",
      "studio.edit.both.*": "apps/web/src/studio/edit/EditNotes.tsx",
      "studio.edit.step.*": "apps/web/src/studio/edit/StepPanel.tsx",
      "studio.edit.web.*": "apps/web/src/studio/edit/WebRow.tsx",
      "studio.edit.texts.place.*": "apps/web/src/studio/edit/TextsRow.tsx",
      "studio.edit.newTemplate.kinds.*": "apps/web/src/studio/edit/NewTemplateDialog.tsx",
      "studio.edit.places.state.*": "apps/web/src/studio/edit/TemplatePlaces.tsx",
      "studio.edit.parts.*": "apps/web/src/studio/edit/PartsPanel.tsx",
      "studio.edit.questions.ask.*": "apps/web/src/studio/edit/FourQuestions.tsx",
      "studio.edit.allow.*": "apps/web/src/studio/edit/AllowIt.tsx",
      "studio.texts.question.*": "apps/web/src/studio/texts/ProjectTextsDialog.tsx",
      "studio.try.right.example.*": "apps/web/src/studio/try/chat/WasItRight.tsx",
      "studio.try.right.mine.*": "apps/web/src/studio/try/chat/WasItRight.tsx",
      "studio.try.right.other.*": "apps/web/src/studio/try/chat/WasItRight.tsx",
      "studio.try.right.what.*": "apps/web/src/studio/try/chat/WasItRight.tsx",
      "studio.try.sheet.*": "apps/web/src/studio/try/chat/sheet-words.ts",
      "studio.try.table.way.*": "apps/web/src/studio/try/TableOfTool.tsx",
      "studio.unit.contentKind.*": "apps/web/src/studio/units/rules-words.ts",
      "studio.unit.contentPlace.*": "apps/web/src/studio/units/rules-words.ts",
      "studio.unit.contentRule.*": "apps/web/src/studio/units/rules-words.ts",
      "studio.unit.has.*": "apps/web/src/studio/units/unit-dialogs.tsx",
      "studio.unit.limits.amount.*": "apps/web/src/studio/units/limits-words.ts",
      "studio.unit.limits.at.*": "apps/web/src/studio/units/LimitsCard.tsx",
      "studio.unit.limits.column.*": "apps/web/src/studio/units/LimitsCard.tsx",
      "studio.unit.limits.deed.*": "apps/web/src/studio/units/LimitsCard.tsx",
      "studio.unit.limits.deedOf.*": "apps/web/src/studio/units/LimitsCard.tsx",
      "studio.unit.limits.end.*": "apps/web/src/studio/units/LimitDialogs.tsx",
      "studio.unit.limits.endMeans.*": "apps/web/src/studio/units/LimitDialogs.tsx",
      "studio.unit.limits.form.per.*": "apps/web/src/studio/units/LimitDialogs.tsx",
      "studio.unit.limits.in.*": "apps/web/src/studio/units/LimitsCard.tsx",
      "studio.unit.limits.layer.*": "apps/web/src/studio/units/LimitsCard.tsx",
      "studio.unit.limits.more.amount.*": "apps/web/src/studio/units/LimitDialogs.tsx",
      "studio.unit.limits.per.*": "apps/web/src/studio/units/limits-words.ts",
      "studio.unit.limits.said.*": "apps/web/src/studio/units/LimitsCard.tsx",
      "studio.unit.limits.state.*": "apps/web/src/studio/units/LimitsCard.tsx",
      "studio.unit.limits.what.*": "apps/web/src/studio/units/LimitDialogs.tsx",
      "studio.unit.limits.wrong.*": "apps/web/src/studio/units/LimitDialogs.tsx",
      "studio.unit.place.text.*": "apps/web/src/studio/units/Belongs.tsx",
      "studio.unit.rule.name.*": "apps/web/src/studio/units/RulesCard.tsx",
      "studio.unit.rule.title.*": "apps/web/src/studio/units/RuleDialogs.tsx",
      "studio.unit.rules.by.*": "apps/web/src/studio/units/RulesCard.tsx",
      "studio.words.key.*": "apps/web/src/studio/changes/values.ts",
      "studio.words.mail.*": "apps/web/src/studio/words.ts",
      "studio.form.type.*": "apps/web/src/studio/form/ValueChoice.tsx",
      "studio.code.kinds.*": "apps/web/src/studio/code/FileList.tsx",
      "studio.code.mark.*": "apps/web/src/studio/code/FileList.tsx",
      "studio.code.newFile.about.*": "apps/web/src/studio/code/NewFile.tsx",
      "studio.code.newFile.kinds.*": "apps/web/src/studio/code/NewFile.tsx",
      "studio.ready.about.*": "apps/web/src/studio/ready/ReadyDialog.tsx",
      "studio.proposals.is.*": "apps/web/src/studio/ready/Proposals.tsx",
      "studio.protect.why.*": "apps/web/src/studio/protect/TryProtect.tsx",
      "studio.protect.half.*": "apps/web/src/studio/protect/TryProtect.tsx",
      "studio.ready.group.*": "apps/web/src/studio/ready/ReadyDialog.tsx",
      "studio.ready.own.runtime.*": "apps/web/src/studio/ready/OwnFields.tsx",
      "studio.ready.own.type.*": "apps/web/src/studio/ready/OwnFields.tsx",
      "studio.ready.own.why.*": "apps/web/src/studio/ready/OwnFields.tsx",
      "studio.reshape.days.*": "apps/web/src/studio/reshape/RecipeForm.tsx",
      "studio.reshape.merge.*": "apps/web/src/studio/reshape/RecipeForm.tsx",
      "studio.reshape.rows.*": "apps/web/src/studio/reshape/RecipeForm.tsx",
      "studio.reshape.sums.*": "apps/web/src/studio/reshape/RecipeForm.tsx",
      "studio.judges.check.*": "apps/web/src/studio/changes/values.ts",
      "studio.judges.chips.*": "apps/web/src/studio/judges/JudgeList.tsx",
      "studio.judges.lines.*": "apps/web/src/studio/judges/JudgeForm.tsx",
      "studio.judges.looksAt.*": "apps/web/src/studio/judges/words.ts",
      "studio.judges.page.*": "apps/web/src/studio/judges/JudgeFacts.tsx",
      "studio.judges.program.begin.*": "apps/web/src/studio/judges/program-draft.ts",
      "studio.judges.program.value.kinds.*": "apps/web/src/studio/judges/ProgramValues.tsx",
      "studio.judges.realWork.*": "apps/web/src/studio/judges/JudgeForm.tsx",
      "studio.judges.sees.*": "apps/web/src/studio/judges/JudgeForm.tsx",
      "studio.judges.texts.*": "apps/web/src/studio/judges/AddAnswers.tsx",
      "studio.map.about.*": "apps/web/src/studio/ontology/EntryView.tsx",
      "studio.map.check.*": "apps/web/src/studio/ontology/EntryView.tsx",
      "studio.map.checked.*": "apps/web/src/studio/ontology/entry-words.ts",
      "studio.map.did.*": "apps/web/src/studio/ontology/map-words.ts",
      "studio.map.does.*": "apps/web/src/studio/ontology/EntryView.tsx",
      "studio.map.done.*": "apps/web/src/studio/ontology/MapView.tsx",
      "studio.map.drafts.count.*": "apps/web/src/studio/ontology/FilePage.tsx",
      "studio.map.field.*": "apps/web/src/studio/ontology/entry-words.ts",
      "studio.map.file.command.*": "apps/web/src/studio/ontology/FilePage.tsx",
      "studio.map.filter.states.*": "apps/web/src/studio/ontology/MapList.tsx",
      "studio.map.found.*": "apps/web/src/studio/ontology/EntryView.tsx",
      "studio.map.history.*": "apps/web/src/studio/ontology/EntryView.tsx",
      "studio.map.kind.*": "apps/web/src/studio/ontology/entry-words.ts",
      "studio.map.match.field.*": "apps/web/src/company-map/matches/MatchParts.tsx",
      "studio.map.match.row.*": "apps/web/src/studio/ontology/entry-words.ts",
      "studio.map.notRight.*": "apps/web/src/studio/ontology/AnswersNotRight.tsx",
      "studio.map.point.*": "apps/web/src/studio/ontology/EntryView.tsx",
      "studio.map.questions.condition.op.*": "apps/web/src/studio/ontology/questions/form-parts.tsx",
      "studio.map.questions.condition.person.*": "apps/web/src/studio/ontology/questions/form-parts.tsx",
      "studio.map.questions.database.why.*": "apps/web/src/studio/ontology/questions/DatabasePage.tsx",
      "studio.map.questions.form.how.*": "apps/web/src/studio/ontology/questions/NumberFields.tsx",
      "studio.map.questions.may.*": "apps/web/src/studio/ontology/questions/TableFields.tsx",
      "studio.map.questions.mayToo.*": "apps/web/src/studio/ontology/questions/AskedCards.tsx",
      "studio.map.questions.newNumber.lacks.*": "apps/web/src/studio/ontology/questions/NumberPage.tsx",
      "studio.map.questions.views.*": "apps/web/src/studio/ontology/MapView.tsx",
      "studio.map.questions.work.*": "apps/web/src/studio/ontology/questions/Working.tsx",
      "studio.map.refused.*": "apps/web/src/studio/ontology/map-words.ts",
      "studio.map.results.count.*": "apps/web/src/studio/ontology/FilePage.tsx",
      "studio.map.results.leftOut.*": "apps/web/src/studio/ontology/FilePage.tsx",
      "studio.map.risk.*": "apps/web/src/studio/ontology/MapList.tsx",
      "studio.map.service.address.refused.*": "apps/web/src/studio/ontology/service/FromWhere.tsx",
      "studio.map.service.connection.access.*": "apps/web/src/studio/ontology/service/ServicePage.tsx",
      "studio.map.service.becomes.*": "apps/web/src/studio/ontology/service/Operations.tsx",
      "studio.map.service.cannot.*": "apps/web/src/studio/ontology/service/Operations.tsx",
      "studio.map.service.compared.*": "apps/web/src/studio/ontology/service/Compared.tsx",
      "studio.map.service.draft.needs.*": "apps/web/src/studio/ontology/service/ServicePage.tsx",
      "studio.map.service.form.*": "apps/web/src/studio/ontology/service/FromWhere.tsx",
      "studio.map.service.look.*": "apps/web/src/studio/ontology/service/Operations.tsx",
      "studio.map.service.name.connection.*": "apps/web/src/studio/ontology/service/ServicePage.tsx",
      "studio.map.service.name.ref.*": "apps/web/src/studio/ontology/service/ServicePage.tsx",
      "studio.map.service.paste.*": "apps/web/src/studio/ontology/service/FromWhere.tsx",
      "studio.map.service.reading.*": "apps/web/src/studio/ontology/service/FromWhere.tsx",
      "studio.map.service.refused.*": "apps/web/src/studio/ontology/service/FromWhere.tsx",
      "studio.map.service.taken.*": "apps/web/src/studio/ontology/service/FromWhere.tsx",
      "studio.map.state.*": "apps/web/src/studio/ontology/EntryView.tsx",
      "studio.map.texts.ended.*": "apps/web/src/studio/ontology/texts/words.ts",
      "studio.map.texts.from.*": "apps/web/src/studio/ontology/texts/CallCard.tsx",
      "studio.map.texts.kind.*": "apps/web/src/studio/ontology/texts/CallCard.tsx",
      "studio.map.texts.list.of.*": "apps/web/src/studio/ontology/texts/CallList.tsx",
      "studio.map.texts.look.promise.*": "apps/web/src/studio/ontology/texts/Beside.tsx",
      "studio.map.texts.measure.side.*": "apps/web/src/studio/ontology/texts/Beside.tsx",
      "studio.map.texts.refused.*": "apps/web/src/studio/ontology/texts/words.ts",
      "studio.map.texts.round.of.*": "apps/web/src/studio/ontology/texts/RoundPart.tsx",
      "studio.map.texts.state.*": "apps/web/src/studio/ontology/texts/parts.tsx",
      "studio.map.texts.thrown.*": "apps/web/src/studio/ontology/texts/CallCard.tsx",
      "studio.map.texts.weak.*": "apps/web/src/studio/ontology/texts/CallCard.tsx",
      "studio.tables.columns.kinds.*": "apps/web/src/studio/tables/ColumnDialog.tsx",
      "studio.tables.columns.missing.*": "apps/web/src/studio/tables/ColumnDialog.tsx",
      "studio.tables.columns.types.*": "apps/web/src/studio/tables/ColumnDialog.tsx",
      "studio.tables.problem.*": "apps/web/src/studio/tables/Findings.tsx",
      "studio.tables.spelling.*": "apps/web/src/studio/tables/table-words.ts",
      "studio.tables.state.*": "apps/web/src/studio/tables/TableEditor.tsx",
      "studio.tables.variants.both.what.*": "apps/web/src/studio/tables/Findings.tsx",
      "studio.tables.variants.choice.*": "apps/web/src/studio/tables/variants/VariantDialog.tsx",
      "studio.tables.variants.compare.*": "apps/web/src/studio/tables/variants/CompareDialog.tsx",
      "studio.tables.variants.wrongValues.*": "apps/web/src/studio/tables/variants/VariantDialog.tsx",
      "studio.tables.ways.*": "apps/web/src/studio/tables/ways.ts",
      "studio.tables.written.*": "apps/web/src/studio/tables/Findings.tsx",
      "studio.parts.cost.line.*": "apps/web/src/studio/parts/Measured.tsx",
      "studio.parts.tests.suite.*": "apps/web/src/studio/parts/Measured.tsx",
      "studio.tests.wrong.*": "apps/web/src/studio/tests/parts.tsx",
      "studio.tests.runs.list.*": "apps/web/src/studio/tests/SetPage.tsx",
      "studio.tests.runs.none.*": "apps/web/src/studio/tests/runs/RunsPage.tsx",
      "studio.tests.runs.column.*": "apps/web/src/studio/tests/runs/RunRow.tsx",
      "studio.tests.runs.mark.*": "apps/web/src/studio/tests/runs/RunRow.tsx",
      "studio.tests.runs.say.*": "apps/web/src/studio/tests/runs/RunRow.tsx",
      "studio.tests.runs.did.*": "apps/web/src/studio/tests/runs/RunRow.tsx",
      "studio.tests.runs.says.*": "apps/web/src/studio/tests/runs/RunRow.tsx",
      "studio.tests.runs.state.*": "apps/web/src/studio/tests/runs/end.ts",
      "studio.tests.runs.kind.*": "apps/web/src/studio/tests/runs/Replaced.tsx",
      "studio.tests.runs.replaced.*": "apps/web/src/studio/tests/runs/Replaced.tsx",
      "studio.tests.runs.into.*": "apps/web/src/studio/tests/runs/IntoProject.tsx",
      "studio.tests.runs.refused.*": "apps/web/src/studio/tests/problems.ts",
      "studio.tests.saved.*": "apps/web/src/studio/tests/SavedPage.tsx",
      "studio.tests.kinds.*": "apps/web/src/studio/tests/SetForm.tsx",
      "studio.tests.sets.tests.*": "apps/web/src/studio/tests/Overview.tsx",
      "studio.tests.package.why.*": "apps/web/src/studio/tests/Overview.tsx",
      "studio.tests.cases.list.*": "apps/web/src/studio/tests/SetPage.tsx",
      "studio.tests.cases.about.*": "apps/web/src/studio/tests/SetPage.tsx",
      "studio.tests.cases.none.*": "apps/web/src/studio/tests/SetPage.tsx",
      "studio.tests.case.because.*": "apps/web/src/studio/tests/CaseCard.tsx",
      "studio.tests.case.result.*": "apps/web/src/studio/tests/CaseCard.tsx",
      "studio.tests.case.decided.*": "apps/web/src/studio/tests/CaseCard.tsx",
      "studio.tests.columns.dayOrders.*": "apps/web/src/studio/tests/ColumnsForm.tsx",
      "studio.tests.columns.personalKinds.*": "apps/web/src/studio/tests/ColumnsForm.tsx",
      "studio.tests.columns.startKinds.*": "apps/web/src/studio/tests/ColumnsForm.tsx",
      "studio.tests.file.characterSets.*": "apps/web/src/studio/tests/FilePage.tsx",
      "studio.tests.file.separators.*": "apps/web/src/studio/tests/FilePage.tsx",
      "studio.tests.file.kept.*": "apps/web/src/studio/tests/FilePage.tsx",
      "studio.tests.found.place.*": "apps/web/src/studio/tests/FileCases.tsx",
      "studio.tours.said.*": "apps/web/src/studio/tours/StudioTours.tsx",
      "studio.trend.csv.*": "apps/platform-api/src/studio/trend/csv.ts",
      "studio.trend.about.*": "apps/web/src/studio/trend/Trend.tsx",
      "studio.trend.measure.*": "apps/web/src/studio/trend/Trend.tsx",
      "studio.trend.save.*": "apps/web/src/studio/trend/Trend.tsx",
      "studio.trend.source.*": "apps/platform-api/src/studio/trend/csv.ts",
      "studio.trend.table.*": "apps/web/src/studio/trend/Trend.tsx",
      "studio.try.chat.test.rows.*": "apps/web/src/studio/try/chat/test-rows.ts",
      "studio.try.comes.fact.*": "apps/web/src/studio/try/Comes.tsx",
      "studio.try.comes.leftOut.*": "apps/web/src/studio/try/Comes.tsx",
      "studio.try.comes.may.*": "apps/web/src/studio/try/Comes.tsx",
      "studio.try.comes.standsFor.*": "apps/web/src/studio/try/Comes.tsx",
      "studio.trend.result.*": "apps/web/src/studio/trend/Trend.tsx",
      "studio.trend.fell.*": "apps/web/src/studio/trend/words.ts",
      "studio.trend.rose.*": "apps/web/src/studio/trend/words.ts",
      "studio.documents.errors.*": "apps/web/src/studio/documents/reading-store.ts",
      "studio.mailDesigns.list.is.*": "apps/web/src/studio/mail-designs/DesignsPage.tsx",
      "studio.mailDesigns.own.places.*": "apps/web/src/studio/mail-designs/words.ts",
      "studio.mailDesigns.own.what.*": "apps/web/src/studio/mail-designs/Look.tsx",
      "studio.mailDesigns.state.*": "apps/web/src/studio/mail-designs/Versions.tsx",
      "studio.tables.dmn.left.*": "apps/web/src/studio/tables/DmnDialog.tsx",
      "studio.tables.dmn.note.*": "apps/web/src/studio/tables/DmnDialog.tsx",
      "studio.tables.dmn.refused.*": "apps/web/src/studio/tables/DmnDialog.tsx",
    });
  });
});

describe("specs.review is both a value and a group", () => {
  it("t('specs.review') still returns Review and a key below it returns its own value", () => {
    const i18n = setupI18n();
    const extra = "specs.review.fnd08TemporaryKey";
    // Flat keys, as en.json stores them (an empty key separator stores the key as one name).
    i18n.addResource("en", "translation", extra, "Requested a review", { keySeparator: "" });
    try {
      expect(i18n.t("specs.review")).toBe("Review");
      expect(i18n.t(extra)).toBe("Requested a review");
      expect(i18n.t("specs.reviewTooltip")).toBe(en["specs.reviewTooltip"]!);
    } finally {
      const bundle = (i18n.store.data.en as Record<string, Record<string, unknown>>).translation!;
      delete bundle[extra];
    }
    expect(i18n.exists(extra)).toBe(false);
    expect(i18n.t("specs.review")).toBe("Review");
  });
});

describe("expectKnownErrorCode", () => {
  const messages = {
    "cloud.errors.workspaceNotFound": "This workspace no longer exists.",
    "web.errors.sessionExpired": "Your session has expired. Sign in again.",
    "specs.collab.errors.conflict": "Someone else changed this.",
    "cloud.errors.seatsOther": "Seats are used up.",
    "cloud.errors.blank": "  ",
  };

  it("returns the key of a code that has a message, with the code in camelCase", () => {
    expect(expectKnownErrorCode("workspace_not_found", "cloud", messages)).toBe("cloud.errors.workspaceNotFound");
    expect(expectKnownErrorCode("workspace-not-found", "cloud", messages)).toBe("cloud.errors.workspaceNotFound");
    expect(expectKnownErrorCode("sessionExpired", "web", messages)).toBe("web.errors.sessionExpired");
    expect(expectKnownErrorCode("conflict", "specs.collab", messages)).toBe("specs.collab.errors.conflict");
    // A code that ends like a plural form is safe: its key segment has no `_other`.
    expect(expectKnownErrorCode("seats_other", "cloud", messages)).toBe("cloud.errors.seatsOther");
  });

  it("names the missing key, and refuses blank messages, unstable codes and other prefixes", () => {
    expect(() => expectKnownErrorCode("quota_exceeded", "cloud", messages)).toThrow('add "cloud.errors.quotaExceeded"');
    expect(() => expectKnownErrorCode("blank", "cloud", messages)).toThrow("has no message");
    for (const bad of ["workspace.not.found", "", "<script>", "_leading", "trailing_", "double__sep", "space d", "ünïcode"]) {
      expect(() => expectKnownErrorCode(bad, "cloud", messages)).toThrow("not a stable code");
    }
    expect(() => expectKnownErrorCode("conflict", "specs" as never, messages)).toThrow("not an error key prefix");
  });

  it("reads en.json by default, and matches PLT-01's error codes on main", () => {
    expect(() => expectKnownErrorCode("fnd08_no_such_code", "web")).toThrow('add "web.errors.fnd08NoSuchCode"');
    // packages/platform-client/src/errors.ts: quota_exceeded → cloud.errors.quotaExceeded, csrf_invalid → cloud.errors.csrfInvalid
    expect(expectKnownErrorCode("quota_exceeded", "cloud")).toBe("cloud.errors.quotaExceeded");
    expect(expectKnownErrorCode("csrf_invalid", "cloud")).toBe("cloud.errors.csrfInvalid");
    expect(expectKnownErrorCode("not_found", "cloud")).toBe("cloud.errors.notFound");
  });
});
