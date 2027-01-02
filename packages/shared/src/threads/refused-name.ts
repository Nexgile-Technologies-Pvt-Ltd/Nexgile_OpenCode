/**
 * #2305: the Git host has a rule for the names of branches, and a push was refused for that. In the words of each host: GitHub's rule for names
 * and the rule that lets nobody create a branch of other names, GitLab's push rule, the branch folders of Azure DevOps and Bitbucket's
 * permissions of a branch. Every other refusal (a message of a commit, an author, a file) the thread repairs in its commits, as its push tells it.
 */

const LINES: readonly RegExp[] = [
  // GitLab (push rules), before and since 15.7, which names the branch
  /GitLab:\s*(Branch name (?:'[^'\n]*' )?does not follow the pattern '[^\n]*)/,
  // Azure DevOps: the folder of a branch lets nobody create one there
  /(TF401027:[^\n]*CreateBranch[^\n]*)/,
  // Bitbucket: permissions of a branch by its name
  /(Permission denied to create branch [^\n]*)/i,
]
/** GitHub's rules of a repository come as a list below this. */
const GITHUB = /GH013: Repository rule violations found for refs\/heads\//
const GITHUB_NAMES = /^(?:remote:)?\s*-\s*((?:Cannot create ref due to creations being restricted|[^\n]*\b(?:branch|ref(?:erence)?) name\b)[^\n]*)/im

/** What the host says against the name of a branch in the words of a refused push; undefined: nothing. */
export function nameRefused(output: string): string | undefined {
  const text = output.slice(-20_000).replace(/\r/g, '')
  const said = LINES.map(line => line.exec(text)?.[1]).find(Boolean) ?? (GITHUB.test(text) ? GITHUB_NAMES.exec(text)?.[1] : undefined)
  return said?.replace(/\s+/g, ' ').trim().slice(0, 300)
}

/** What a thread is told then. `example`: a name of the form that most companies have. */
export function nameRefusedNote(branch: string, said: string, example: string): string {
  return [
    `The Git host did not take your push because of the name of your branch \`${branch}\`: ${said}`,
    `Give the branch a name that the repository's rule takes (look at its other branches with \`git branch -r\`), such as \`${example}\`: run \`git branch -m <new name>\` as a command of its own, and then \`git push -u origin <new name>\` as the next one. Do not create a second branch. This app follows the new name, also for your pull request.`,
    'In your report, name the rule and say that new threads can have such names from the start: Workstream settings, Environment, **Names of branches**.',
  ].join('\n\n')
}
