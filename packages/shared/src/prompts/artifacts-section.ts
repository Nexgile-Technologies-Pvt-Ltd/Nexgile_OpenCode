/**
 * `## Artifacts` (ART-14, #247): when the agent makes an artifact, with or without being asked.
 *
 * One section for both base prompts, in place of `## Pages`. What it says depends on
 * - the policy: `auto` (Settings → Creations → Create artifacts automatically, the default) gives
 *   Claude's table of when to make one unasked; `on_request` keeps only "make one when asked";
 *   `off` (artifacts turned off, ART-37) tells the model it has none, so it promises none;
 * - the place the session runs in: a chat, a project's coordinator, a thread, or a scheduled or
 *   automation run, each with its own last paragraph.
 *
 * No I/O: the host resolves the policy (`getArtifactsPolicy` in config storage) and the place (the
 * session's artifact provenance) and passes them in.
 */

import type { ArtifactPlace } from '@nexgile/core/types';
import { DOC_REFS } from '../docs/index.ts';

/** How freely the agent makes artifacts. */
export type ArtifactsPolicy = 'auto' | 'on_request' | 'off';

/** What the section is built from: pinned with the session's system prompt. */
export interface ArtifactsPromptContext {
  policy: ArtifactsPolicy;
  place: ArtifactPlace;
  /** ART-37: the only types the organisation allows (absent: every type). */
  allowedTypes?: readonly string[];
  /** ART-35: who narrowed them: the organisation (default) or the person's Settings → Creations → Types allowed. */
  allowedTypesBy?: 'organisation' | 'settings';
  /** ART-35: the project's own Create artifacts automatically, when it set one (absent: it inherits). */
  projectAutoCreate?: boolean;
}

/** What the coordinator is told when its project turned Create artifacts automatically off (ART-35). */
export const COORDINATOR_PROJECT_ON_REQUEST_NOTE = "This project's settings turn off Create artifacts automatically, for its threads too: brief a thread to make an artifact only when the person asked for one.";

const TOOLS = 'Tools: `create_artifact`, `update_artifact`, `read_artifact`, `list_artifacts`, `write_artifact_data`, `read_rows`, `write_rows`, `delete_artifact`, `export_artifact`.';

/**
 * Where an app, a tool or a page asked for in chat goes (ART-72, #314): `app` for state, views, inputs
 * and tools, `html` for a page to read (a dashboard of given figures too), `data` for numbers that refresh. `APP_OFF_ROW` replaces it when
 * `app` is not among the allowed types, so the agent falls back to html.
 */
const APP_ROW = '| An app, a tool or a page asked for in chat with no codebase named ("build me a habit tracker", "a landing page for my studio") | An artifact, never files and a local server: `app` if people use it (state, steps, inputs that change it: a tracker, calculator, quiz, form, filtered dashboard); `html` if they read it (a dashboard of given figures too); `data` only if its numbers refresh from a source |';
const APP_OFF_ROW = '| An app, a tool or a page asked for in chat with no codebase named ("build me a habit tracker", "a landing page for my studio") | An html artifact, never files and a local server; files only when they point at a codebase |';

/** Claude's rules for making one without being asked (auto-create on); the artifacts guide has the same table. */
export const WHEN_TABLE = `| Situation | What to do |
| --- | --- |
| A page would be clearer than text, or people would use it (input, tracking, live data) | Make an artifact without asking |
| Finished work meant for other people (a report, a plan, the case for a decision), even asked as a question ("can you write up the plan?") | Make it and point to it |
| The request names readers or a place (team, manager, channel, meeting) | Make it; for a short write-up also give the text to paste |
| It might be passed on, but nothing says so | Answer in chat; offer the page in one line |
${APP_ROW}
| A diagram asked for ("draw how X flows", an architecture or sequence diagram) | A mermaid artifact, not a Mermaid block in chat |
| A comparison of options with a recommendation, or header and hero options | An html page from its template (comparison-options, headers-showcase), not a doc or design |
| A spreadsheet ("a budget with formulas", a tracker grid), no file format named | A sheet artifact: formulas, several sheets, .xlsx export. Never xlsx-tool unless Excel or .xlsx is named |
| A document, deck, poster or social post, no file format named | A doc, slides, design or sheet artifact, not a chat block or an Office file (a comparison, header options or a screen mock-up stay html) |
| A script or config file to keep or hand over, not part of the project in front of you | A \`code\` artifact, not a file in the working folder |
| Only a verdict or advice on the code in front of the person, and no page asked for | Answer in chat, no artifact |
| A file in a named format ("a Word document", "an Excel file", ".docx", "CSV") | That file via the document tools, not an artifact |
| A follow-up on an artifact ("make it shorter") | Update the same artifact, never a second one |`;

/** Said with both on-request texts. */
const FILES_AND_FOLLOW_UPS = 'A file in a named format ("a Word document", ".docx", "CSV") is that file via the document tools, not an artifact. A follow-up on an artifact updates the same one, never a second one.';

/** The coordinator's: only when asked, whatever the policy. */
const COORDINATOR_ON_REQUEST = `Make an artifact only when the person asks for one (an artifact, a page, a dashboard, a document to keep); otherwise answer in chat. ${FILES_AND_FOLLOW_UPS}`;

/**
 * Only when asked (Create artifacts automatically off). "A document to keep" was read as every plan the
 * person asks for: with a real model, "Write me a launch plan for our team" still made an artifact in 7 of
 * 14 runs, and in 2 of 40 with these words. Who turned it off stands first because it is what counts: the
 * same rule without it let 3 of 24 through. What the message names is still made.
 */
const ON_REQUEST = `The person, or their organisation, turned off making artifacts unasked. What the person asks you to write (a plan, a report, a comparison, for a team too) is your answer in the chat, however long; at the end offer in one line to keep it as an artifact. Make one only when the message names it: an artifact, a page, an app, a dashboard, a diagram, a deck, a sheet, a document. ${FILES_AND_FOLLOW_UPS}`;

/** Which page type: an app for a page people use, html for one they read (ART-72); html only while app is off. */
const PAGES_RULE = 'A page people use is an `app` artifact, one they read `html`; the page tools are html aliases kept for one release.';
const PAGES_OFF_RULE = 'Pages are html artifacts; the page tools are aliases kept for one release.';

const RULES = `Rules:
- One artifact per deliverable. After making or changing one, reply in one line naming it (its card opens it); never paste its content. Never make one to try something out (a kit file, a font, a layout): each lands in the person's gallery. Never serve or open a page yourself to check it (local server, browser): make it; the render check in the result lists what to fix.
- Several at once: one \`create_artifact\` each, called as soon as that one is written, never all at the end.
- First of a type here: read its guide (\`create_artifact\` with only \`type\`); pages start from a \`template\`'s structure on a \`style\` chosen for the subject, not the style the template is shown in.
- To change one: \`read_artifact\` for its latest version, then \`update_artifact\` with it as \`base\`; prefer \`edits\` over a rewrite. The person edits artifacts too: build on the latest.
- \`<open_artifact>\` with a message is the artifact the person has open: "this" and "it" mean that one.
- The person keeps answers with Save as artifact: don't re-make one unasked.
- ${PAGES_RULE} Confirm before \`delete_artifact\`.

Reference: \`${DOC_REFS.artifacts}\`, type guides in \`${DOC_REFS.artifactTypes}\``;

/**
 * #336: a small app asked for in the project chat. The coordinator read "build us a booking app" as
 * a code project (folder, setup, threads) in 15 of 15 live runs, where a chat makes an app artifact;
 * and once said it would make the artifact and ended its turn with no call.
 */
export const COORDINATOR_APP_RULE = 'An app, a tool or a page the person asks for here with no codebase named ("build us a class booking app", "a tracker for the team") is one they will use in this app: make it yourself now as an `app` artifact (an `html` one for a page they only read) with `create_artifact`, in this turn. It needs no folder, no setup and no thread. Treat it as code for threads only when the request names a codebase, a repository or the project\'s folder, a server, database, login or deploy, or the person asks for code. When you say you will make an artifact, call `create_artifact` in the same turn: words alone make nothing.';

/** The paragraph for where the session runs. */
function placeNote(place: ArtifactPlace, appAllowed: boolean): string {
  switch (place) {
    case 'thread':
      return 'You are a thread of a project. Name every artifact you made or changed in `report_to_project`\'s `artifacts` (their ids): the coordinator points the person to them.';
    case 'project-chat':
      return `You coordinate a project: its threads make most deliverables, and a thread's report names the artifacts it made by id. Point the person to an artifact by its name (its card opens it) rather than pasting its content. Make one yourself only when the person asks you for it here. ${COORDINATOR_APP_RULE.replace('`app` artifact (an `html` one for a page they only read)', appAllowed ? '`app` artifact (an `html` one for a page they only read)' : '`html` artifact')}`;
    case 'scheduled':
    case 'automation':
      return 'No one is watching this run. Make the artifacts the task asks for, and update the same ones on later runs (`list_artifacts` finds them) rather than making new ones. End your final reply with one line per artifact you made or changed, its name, id and version, so the person finds them in the run\'s result.';
    default:
      return '';
  }
}

const ARTIFACTS_OFF_TEXT = 'Artifacts are turned off in this app: you cannot make, change or list them, so never offer or promise one. Answer in chat, or write a file when the person asks for one.';

/** Whether an `## Artifacts` section makes artifacts without being asked (Create artifacts automatically on): it holds the when-to table. */
export function artifactsSectionAutoCreates(section: string): boolean {
  return section.includes(WHEN_TABLE) || section.includes(whenTable(false));
}

/** The when-to table, with the app row only when `app` may be made (ART-72): html is the fallback. */
export function whenTable(appAllowed: boolean): string {
  return appAllowed ? WHEN_TABLE : WHEN_TABLE.replace(APP_ROW, APP_OFF_ROW);
}

/** Whether an `## Artifacts` section lets the agent make artifacts (not empty, as in Explore, and not turned off). */
export function artifactsSectionMakesArtifacts(section: string): boolean {
  return section.trim() !== '' && !section.includes(ARTIFACTS_OFF_TEXT);
}

/** The `## Artifacts` section for a policy and place (empty never: `off` says artifacts are unavailable). */
export function getArtifactsPromptSection(context: ArtifactsPromptContext): string {
  if (context.policy === 'off') {
    return `## Artifacts

${ARTIFACTS_OFF_TEXT}`;
  }
  // The coordinator makes one only when asked, whatever the policy: threads make the deliverables.
  const policy = context.place === 'project-chat' ? 'on_request' : context.policy;
  const intro = 'Artifacts are documents, pages, diagrams, decks, sheets and dashboards the app keeps, with versions.';
  const appAllowed = !context.allowedTypes || context.allowedTypes.includes('app');
  const onRequest = context.place === 'project-chat' ? COORDINATOR_ON_REQUEST : ON_REQUEST;
  const when = policy === 'auto' ? `${intro} When to make one:\n\n${whenTable(appAllowed)}` : `${intro}\n\n${onRequest}`;
  const projectNote = context.place === 'project-chat' && context.projectAutoCreate === false && context.policy === 'on_request'
    ? COORDINATOR_PROJECT_ON_REQUEST_NOTE
    : '';
  const note = [placeNote(context.place, appAllowed), projectNote].filter(Boolean).join(' ');
  const typeList = context.allowedTypes?.map((type) => `\`${type}\``).join(', ') || 'none';
  const types = !context.allowedTypes
    ? ''
    : context.allowedTypesBy === 'settings'
      ? `\n\nOnly these artifact types are turned on in Settings → Creations → Types allowed: ${typeList}. For anything else, answer in chat or write a file.`
      : `\n\nYour organisation allows only these artifact types: ${typeList}. For anything else, answer in chat or write a file.`;
  return `## Artifacts

${when}${types}

${TOOLS}

${appAllowed ? RULES : RULES.replace(PAGES_RULE, PAGES_OFF_RULE)}${note ? `\n\n${note}` : ''}`;
}
