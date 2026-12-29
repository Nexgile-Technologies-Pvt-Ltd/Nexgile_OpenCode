/**
 * CWK-2: what the agent of a cloud run with steps is told: the steps of its first message, and the message that begins another round
 * when somebody asks for a change. Model-facing English. Which step is done is decided by the app (`run-steps.ts`); `report_step`
 * answers with what is missing.
 */
import { EXPLORE_MODE_SLUG } from '../modes/prompts/explore-prompt.ts'

const TRY_STEP = '4. Try. Call `try_it_out` once the tests are reported. The app starts the application from your checkout, and another agent, which does not know what you changed, goes through the acceptance criteria as a user. It takes some minutes; you wait for the answer. Say how the application starts (`start`, `setup`) when the repository has no `.nexgile/start.json`, as its README says it, with made-up data only; and in `look_at` where on the screen the change is to be found. Repair what does not hold, run the tests again, report "tests" again, then call `try_it_out` again. When it cannot be started here, go on: the pull request says so.'

/** The section of a thread's first message that says how its run goes. `files`: the item's documents in its checkout. */
export function runStepsSection(input: { opensPullRequest: boolean; checks?: boolean; triesOut?: boolean; files: readonly string[]; askedBy?: string }): string {
  const has = (name: string) => input.files.some(file => file.endsWith(`/${name}`))
  const meetings = input.files.filter(file => file.includes('/meetings/'))
  const files = input.files.length
    ? `It cannot see your task, so name the files to it: ${input.files.map(file => `\`${file}\``).join(', ')} (git ignores that folder), and the spec's documents that the item names under \`.nexgile/specs/\`.`
    : 'It cannot see your task, so give it the item\'s brief and criteria, and the spec\'s documents that the item names under `.nexgile/specs/`.'
  return [
    '## The steps of this run',
    `People follow this run step by step: plan, build, ${input.checks ? 'a check by a second agent, ' : ''}tests${input.triesOut ? ', a try in the running application' : ''}${input.opensPullRequest ? ', pull request' : ''}. Most of them do not read code. Go through the steps in this order, and call \`report_step\` when the plan, the build and the tests are over. Its \`summary\` is one or two sentences for those people: what came of the step, in the words of the item, without names of files or functions.`,
    '',
    `1. Plan. Before you change anything, send two sub-tasks at the same time, with one call of \`new_parallel_tasks\`, both in mode "${EXPLORE_MODE_SLUG}", which only reads:`,
    `   - One reads what is wanted${meetings.length ? ', the meetings too' : ''}. ${files} It answers what has to be true in the end, what was decided already${has('design.md') ? ', what the design shows' : ''}, and what is open or contradicts itself.`,
    '   - One reads the code: which files the change concerns, how the code there does such things now, which tests cover it, and how the tests are run.',
    '   Write the plan from their answers: what you change and where, what stays as it is, and how you check it. Then `report_step` with step "plan" and the plan (Markdown, at most 3,500 characters). It is posted on the item. Nobody has to approve it: go on at once.',
    `2. Build. Make the change and its tests.${input.checks ? ' Read your own diff once as somebody else would, and put right what you see.' : ''} Then \`report_step\` with step "build".${input.checks ? CHECKED : ''}`,
    '3. Tests. Run all the tests that your change can break, yourself, in this chat and in the foreground, so that the output ends with the counts (no `grep`, `head` or `tail` on it). Fix what fails and run them again. Then `report_step` with step "tests".',
    ...(input.triesOut ? [TRY_STEP] : []),
    ...(input.opensPullRequest
      ? [`${input.triesOut ? 5 : 4}. Pull request. Commit, push and open it as your landing rules say. The app finds it by itself: there is nothing to report for this step.`]
      : ['This run opens no pull request.']),
    '',
    'The app looks itself whether a step is done, and `report_step` answers what is missing when it is not: do that, and do not only say it again. A step that cannot be done is no reason to stop: report it with state "not_possible" and say why in its summary ("This repository has no tests."), then go on with the next. When files change after the tests ran, run them again and report "tests" again.',
  ].join('\n')
}

/** What comes after the build where a second agent checks (CWK-3). */
const CHECKED = ' A second agent, which is told what is wanted and not how you built it, then reads the change, and `report_step` waits for it: that can take some minutes. When it finds something that stops the change, the answer lists it: look each finding up in the code, fix what is wrong, and report "build" again; where a finding is no problem, say why in `answers`. A new agent then checks. You start none yourself, and what is left after three checks goes to the person.'

/**
 * The note that goes with a person's words when they ask for a change after the run ended (`round`: 2 or later). `editsPullRequest`: the
 * agent can change the words of its pull request, which is so on GitHub. One that had written "`shop.mjs` is unchanged" there left it so
 * after a round that changed the file. `branch`: the thread's own, named because a bare `git push` waits for a person.
 */
export function runRoundNote(input: { round: number; askedBy: string; opensPullRequest: boolean; hasPullRequest: boolean; editsPullRequest?: boolean; branch?: string; checks?: boolean; triesOut?: boolean }): string {
  const who = input.askedBy.replace(/\s+/g, ' ').trim().slice(0, 100) || 'A person'
  return [
    `${who} looked at the result of your run and asks for a change with this message. It begins round ${input.round} of the run, with the steps build, ${input.checks ? 'a check by a second agent, ' : ''}tests${input.triesOut ? ', try' : ''}${input.opensPullRequest ? ' and pull request' : ''}. There is no plan step and nobody has to approve anything.`,
    `Change what is asked and what it needs, nothing else; what was built before stays as it is unless the message says otherwise. Then \`report_step\` with step "build"${input.checks ? ' (a second agent then reads the change as at first, and the answer lists what it finds)' : ''}, run the tests again, \`report_step\` with step "tests".`,
    ...(input.triesOut ? ['Then call `try_it_out`: another agent goes through the acceptance criteria and what this message asks for in the running application. Say in `look_at` where the change is to be found, and repair what does not hold.'] : []),
    input.opensPullRequest
      ? input.hasPullRequest
        ? `Commit and push to the same branch${input.branch ? `, with \`git push origin ${input.branch}\` as a command of its own` : ''}: your pull request takes the change. Do not open another one, and never merge it.${input.editsPullRequest ? ' Then read its description again (`gh pr view --json title,body`): it has to say what the pull request changes now. Correct what is no longer true in it and add what is new (`gh pr edit --body-file -`), and keep every line between marks such as `<!-- nexgile… -->` and `<!-- /nexgile… -->`, which the app writes.' : ''}`
        : 'Commit, push and open the pull request as your landing rules say. Never merge it.'
      : 'This run opens no pull request: commit on your branch.',
    'When the message asks for something you cannot do or do not understand, say so with your report (outcome blocked and a question). End with `report_to_project`.',
  ].join('\n')
}
