/**
 * The shared app runs on a person's own computer and, in the web app, in a cloud workspace (#1165). There "this computer"
 * is read as the computer in front of the reader, while commands, hooks, servers and schedules run in the workspace, and
 * "while the app is open" is not when a schedule runs. So a text of a screen that both show says it in words that are
 * true for both ("here", "this workspace's computer"), or the component picks between two keys.
 */
import { describe, expect, it } from "bun:test";
import enMessages from "../locales/en.json";

const en = enMessages as Record<string, string>;

/** Prefixes of texts that only the web app and the services show: there "your computer" is the reader's. */
const NOT_SHARED = /^(?:web|cloud|specs|studio|notifications)\./;

const OWN_COMPUTER = /\b(?:this|your) (?:computer|machine|mac|pc)\b(?!'s|-wide)|the app (?:is|was) closed|when the app closed|while Nexgile Code is open/i;

/** Texts that may say it, by why: a prefix that ends in a dot stands for every key below it. */
const MAY_SAY_IT: Readonly<Record<string, string>> = {
  "builtIn.the-system-ended-its-process-81ee8bb7": "an agent of the desktop app; one of a workspace says that the workspace ran out of memory (agent/error-sentences.ts)",
  // Only the desktop app shows them: it runs on the computer they speak of
  "allWork.about": "the desktop app's page All work; the web app says allWork.aboutCloud",
  "allWork.side.computer": "the filter of the desktop app's page All work, which the web app does not show",
  "adminApproval.": "the desktop app asks before it installs a program with an administrator's password",
  "apiSetup.provider.lmStudioDescription": "LM Studio is a program of the person's computer",
  "appShell.schedulingRequiresYourMachineToBe": "a schedule of the desktop app; the web app shows its _cloudWorkspace text",
  "browser.pageCard.browseTitle": "the system's file dialog",
  "browser.popOutHint": "a window of the desktop app",
  "chat.toCloud.": "the panel of the desktop app that sends a chat, and the card of a chat that came back",
  "chat.localFolders.": "the desktop app lets the cloud use folders of the computer it runs on",
  "companyMap.own.": "the questions that a chat of the desktop app asks the company map, and its row in the settings (renderer/host/desktop/company-map)",
  "tray.": "the menu of the desktop app in the bar of the system",
  "settings.enterprise.managed.key.allowCloudFolders": "what an administrator set for the computer of the desktop app",
  "chat.toComputer.": "the question of the desktop app that brings a chat of the cloud (the web app asks its own, cloud.toComputer)",
  "chat.codingMode.repos.workspace": "a folder of the person's computer beside repositories of GitHub",
  "chat.codingMode.setup.existingHint": "a folder of the person's computer",
  "chat.computerUseCommand.": "computer use, which a cloud workspace does not offer",
  "slash.prompt.computer-use.description": "computer use, which a cloud workspace does not offer",
  "settings.computerUse.": "computer use, which a cloud workspace does not offer",
  "feedback.descriptionLocal": "an installation without a feedback server",
  "openOutside.": "the desktop app asks in the system's own window before a link or a file starts another program (main/open-outside.ts)",
  "onboarding.providerForm.groupLocal": "models that run on the person's computer",
  "projectSettings.keepAwake.unavailable": "a setting of the desktop app",
  "settings.ai.decisions.": "a local model",
  "settings.bringSetup.cloudHint": "the page in a folder of the desktop app",
  "settings.about.updatesOffDesc": "the updates of the desktop app",
  "settings.background.": "a settings page of the desktop app",
  "settings.browser.": "the browsers installed beside the desktop app",
  "settings.extensions.vscode.": "the VS Code installed beside the desktop app",
  "settings.office.": "the Office add-ins of the desktop app",
  "settings.plugins.claudeSync.description": "the Claude Code installed beside the desktop app",
  "settings.privacy.credentialsFile": "the desktop app's own key store",
  "voice.": "transcribing beside the desktop app",
  // Only the web app shows them: a page's file field takes a file of the computer in front of the reader there
  "browser.pageCard.browseTitle_cloudWorkspace": "the browser's own file chooser",
  "browser.pageCard.pickingDialog_cloudWorkspace": "the browser's own file chooser",
  "companyMap.model.from.files": "the files that a page of the web app reads in the reader's own browser",
  // True in both: the microphone and the model that turns speech into text are at the computer in front of the reader
  "dictation.": "the reader's own computer, which the sound does not leave",
  "settings.bringSetup.home.": "the reader's own computer, whose home folder a cloud workspace cannot read",
  "settings.bringSetup.lead.sent": "the reader's own computer, which the keys do not leave",
  "workbench.vsCode.": "the VS Code on the reader's own computer, which reaches the workspace over SSH",
  // Picked by the host (ProjectSchedules and ScheduleTaskDialog)
  "projectSchedules.dialogDescription": "the web app shows cloud.schedules.dialogDescription",
  "scheduleCommand.workspaceDescription": "the web app shows cloud.schedules.workspaceDescription",
  // Says it as the opposite of "This workspace", for the skills of every workspace of the machine
  "settings.skills.overrides.scope.machine": "one of two scopes",
};

const maySay = (key: string) => Object.keys(MAY_SAY_IT).some((entry) => (entry.endsWith(".") ? key.startsWith(entry) : key === entry));

describe("whose computer a text speaks of (#1165)", () => {
  it("a text that the web app shows too does not call the workspace's computer the reader's", () => {
    const wrong = Object.keys(en).filter((key) => !NOT_SHARED.test(key) && OWN_COMPUTER.test(en[key]!) && !maySay(key));
    expect(wrong).toEqual([]);
  });

  it("names no text that has gone or no longer says it", () => {
    const stale = Object.keys(MAY_SAY_IT).filter((entry) => !Object.keys(en).some((key) => (entry.endsWith(".") ? key.startsWith(entry) : key === entry) && OWN_COMPUTER.test(en[key]!)));
    expect(stale).toEqual([]);
  });
});
