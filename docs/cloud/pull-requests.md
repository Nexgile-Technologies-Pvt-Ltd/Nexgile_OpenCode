# Pull requests, from the first look to the merge

For administrators. Agents open pull requests faster than people can read them. Six things help: each pull request is read once before a person reads it, people read and decide on a page that is made for it, small texts can be approved by a rule, each change carries the right name, follows your team's template, and a large one comes in steps. This page says for each one where it is, what it needs from you, what it costs and who may do what. A merge request of GitLab is called a pull request here too.

**An agent never merges, and never approves.** A person does, or, where an Owner allowed it, a rule that counts approves a small text. Nothing here opens a way around the rules of your branches.

## Where to begin

| First | Because |
| --- | --- |
| The automatic review of one repository whose team reads many pull requests | It changes nothing, a limit holds its cost, and after a week its numbers say how many findings were repaired and how many were no problem |
| The page for reading | It costs next to nothing, and people find what waits for them |
| Names and signatures of commits | Each person links an account once, and that takes a few days |
| A rule that approves | It needs the review first, and watches for 14 days before it may do anything |

All of them but your template have a switch of their own, which whoever runs the service turns on.

## The automatic review

**Where:** **Settings**, **Git**, **Review pull requests** at a repository; its settings, limits and numbers stand under **Automatic review**. **What it needs:** an AI connection that every workspace may use, and a connection of the repository that may write comments.

- Each new commit of a pull request is read. What is wrong stands beside its lines, as **Must be fixed**, **Should be fixed** or **Note**, with the reason and, where it is possible, the change that repairs it.
- The check "Nexgile review" is red while something must be fixed, where you want that. To hold a merge back, ask for that check in the rules of the branch at your Git host.
- Write what matters to your team into a file `REVIEW.md` in the repository. It is read from the branch that the pull request goes into, so nobody can change the rules for their own.
- The page of a pull request says whether the review found nothing, runs, or was left out at a limit. **Review again** has it read once more.
- Who answers **Not a problem** teaches it. **Let an agent fix it** gives a finding to an agent, which offers the repair as a pull request.
- **What it costs:** all reviews of one pull request together at most 2 US dollars, until you set another limit for a pull request, a day or a month. What one costs depends on your model and on the size of the change: the page has the cost of each pull request.
- **Who may do it:** Owners and Admins turn it on and set the limits. Editors answer findings. Who may read the repository reads them.
- Pull requests from forks are left out until you allow them: whoever opens one is a stranger, and each review costs money.

It reads what changed and what is around it, and nothing else. A mistake that it does not find is still there: it does not take the place of the person who approves.

## Approving small texts by a rule

**Where:** **Settings**, **Git**, **Automatic review**, **Approve by rule**. **What it needs:** the automatic review, and an Owner who opens the lock right after a sign-in.

- While it says **Locked: agents never approve**, no rule approves anything. Leave it so, and nothing changes for your team.
- A rule names files such as `docs/` or `*.md`, how many lines, whose pull requests and which checks. A program counts these. No agent is asked, so no sentence in a pull request can talk its way through.
- A new rule watches for 14 days and writes down what it would have approved. Compare that with what your people decided before you let it approve.
- It never approves what has an owner in `CODEOWNERS`, what an agent of Nexgile wrote, what has an open finding, or files that steer a pipeline.
- A new commit takes the approval away, and **Take it back** does so by hand. Each approval has a record with the rule as it was then, for a year.
- **A rule never merges.** Whether its approval is enough is for the rules of the branch at your Git host.

## Reading and deciding

**Where:** **Cowork**, **Overviews**, **Pull requests**. **What it needs:** people who link their own account under **Account**, **Git accounts**, when they want to approve or merge here.

- One list holds the open pull requests of all connected repositories. It says which wait for you, which checks are red, and which ones agents opened.
- The page of a pull request puts its files in the order in which they make sense. Files that need no reading stand at the end. A new commit makes only that unread which it changed.
- A question about the lines is answered in a few seconds. Question and answer are for the eyes of the person who asked.
- Comments, approvals and merges go to your Git host in the person's own name. Without a linked account a person can comment through our bot, which says for whom, and cannot approve or merge.
- Before a merge the page says what speaks against it: a finding that must be fixed, a red check, somebody who asked for changes. The rules of your Git host have the last word.
- **What it costs:** the explanation of a pull request and each answer cost mostly less than a cent, and count in your usage.

## The name on a commit

**Where:** **Settings**, **Git**, **Whose name stands on a commit and a pull request?**, and below it **Signed commits**.

| Choice | What your Git host shows |
| --- | --- |
| **Our bot** | The commit and the pull request are the bot's |
| **Our bot, the person beside it** | The bot's, with the person as co-author of each commit |
| **The person** | The person's, for whom an agent worked. Each person links their account once |

- Choose **The person** where your rules ask that nobody approves their own work: your Git host then knows whose work it is.
- A commit can also be signed, so that your Git host shows it as verified. That needs an account at the Git host that holds the key: [Signed commits](/guides/signed-commits) has the steps for each host.

## Your template, and large changes in steps

Neither needs anything from you.

- **The template:** every pull request that an agent opens follows the template that your repository has for it. A box is ticked only where it is known to be true; all others are for a person.
- **Steps:** in a workstream somebody asks for a large change "as a stack". Each step is a pull request of its own that stands on the one before. When a lower one changes, the app brings the upper ones up to date. **Merge stack from below** merges them one after the other, and only a person can press it.

## When a check fails

An agent that opened a pull request reads why its check failed, at GitHub, GitLab, Azure DevOps and Bitbucket, and repairs it in its own branch. It tries at most three times a day for one pull request; after that it waits for a person. Passwords and keys in the log are taken out before an agent reads it.

## What differs between the Git hosts

| | GitHub | GitLab | Azure DevOps | Bitbucket |
| --- | --- | --- | --- | --- |
| The review begins | at once | at once with the webhook, else within 5 minutes | at once with the service hooks, else within 5 minutes | at once with the webhook, else within 5 minutes |
| The check has a button to run it again there | yes | no, **Review again** is here | no, **Review again** is here | no, **Review again** is here |
| Pull requests from forks | where you allow it | where you allow it | where you allow it | on a server of your own only |
| A rule can approve | yes | yes | yes, but it cannot see who may still write: name the accounts | yes, but it cannot see who may still write: name the accounts |
| A stack is merged from here | yes | yes | yes | in the cloud; on a server of your own a person merges each step there |
| Signed commits are shown as verified | yes | yes | not there: it checks no signatures | yes |

GitLab, Azure DevOps and Bitbucket were tried with made-up services that answer and refuse as the documents of each vendor say, not yet with a real account. Try one repository with little traffic first.

## What an agent can never do here

- Approve or merge a pull request, or press a button that does.
- Open the lock for rules that approve, make a rule, or change a limit.
- Write into the branch of a person: a repair is offered as a pull request into it.
- Change the rules of a review in the pull request that is being reviewed.
- Use the account of a person for anything but that person's own work.
