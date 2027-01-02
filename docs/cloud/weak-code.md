# Find what is weak in your code, and have it repaired

For administrators. Everything that looks for weak code writes into one list, and from that list an agent repairs it with a pull request that a person merges. This page says for each part where it is, what it needs from you, what it costs and who sees what. Each part is switched on by whoever runs the service.

## Where to begin

| First | Because |
| --- | --- |
| The scanner that you have already | Its list is there within minutes, nothing new is paid for, and what goes together can be repaired together |
| **Are we affected?** | It needs no setting: the lock files of every connected repository are read by themselves |
| One search of one repository that matters | You see before the start what it will cost, and it changes nothing |
| Attack tests | They need a test system, a proof that it is yours, and an agreement. Read the results of the others first |

## The list of findings

**Where:** **Cowork**, **Overviews**, **Security**.

- One weakness is one entry, whoever found it and however often: our own search, the review of a pull request, a scanner, the list of known weaknesses, an attack test. The entry names all of them.
- It stays the same entry when its lines move or its file gets another name. What a person said of it ("Not a problem", with a reason) holds from then on, and nobody is told of it again.
- **Let an agent repair it** starts a thread. It checks first whether the finding holds, makes the smallest change, adds a test, and opens a pull request. The finding counts as repaired once a person has merged that, never because the agent says so.
- **Settings** on the page says from which severity on Owners and Admins get a message, and whether an Editor may accept a risk until a day.
- **Who sees it:** whoever may open the repository at the Git host. A finding of another repository is in no list and no number. Editors decide about findings and start repairs; a Viewer reads.

## Searches of a whole repository

**Where:** **Cowork**, **Overviews**, **Searches**. **What it needs:** an AI connection that the organisation may use.

- Five searches: weaknesses, slow places, unused code, missing tests, and barriers for people who use a keyboard or a screen reader.
- A second agent tries to disprove each suspicion. Only what holds is written down, with the way line by line, and a program looks up every line in the code.
- The machine of a search reads the repository and nothing else. It cannot write, run your code, or reach any address but the model and your Git host.
- **What it costs:** the page says it before you press **Start**, and no search goes over its limit. Six small programs cost 6 to 14 cents each with a small model, 6,700 lines of daily code 87 cents; a large model costs ten to twenty times as much.
- **Settings** repeats a search each night for what changed, each month for everything, or before a version, each with a limit of its own.

## Scanners that you have already

**Where:** **Cowork**, **Overviews**, **Security**, **Scanners**. **What it needs:** for GitHub and GitLab nothing but the connection that you have; for SonarQube and Snyk a token; for any other one a file in the format SARIF.

- Each scanner is read every hour. When one is away, the list stays as it was read last, and the page says so.
- **Write states back** carries "not a problem" in both directions. It is off until you turn it on.
- **Repair in groups** raises packages and repairs one kind of mistake in many files, with at most five pull requests open at once.
- All of them were tried with made-up services that answer as their documents say, not yet with a real account: connect one with a single project first.

## A new weakness this morning

**Where:** **Cowork**, **Overviews**, **Security**, **Are we affected?**

- Write a package with its versions, such as `left-stream before 2.4.1`, or the number of a weakness. The answer for all repositories is there in less than a second, with the version, since when, and who looks after it.
- **Let agents repair all** gives each affected repository a thread and a pull request of its own.
- The open database of weaknesses is read once a day. Which packages you use is compared here: no name of a package leaves the platform.
- **Mark a version** has a release that your customers run read as well.

## Attack tests on a test system

**Where:** **Cowork**, **Attack tests**.

- The target is an address of a test system, with an ending that [your installation allows](attack-tests.md#which-names-may-be-a-target). You prove that it is yours, and it is looked at again before each run.
- Only an Owner accepts the agreement, right after a sign-in: which addresses, on which days and hours, how many requests a second, with which accounts, and whom to call.
- Every request goes through a gateway that lets nothing else through. **Stop** closes it within a second.

## Passages of public code

**Where:** **Cowork**, **Overviews**, **Searches**, the card **Copied from public code?**. An Owner or Admin turns it on there.

- Before a thread opens a pull request, its new lines are compared with open source projects. You say for each kind of licence what happens: nothing, name it in the pull request, or write it anew.
- It uses no AI model and costs nothing.

## What an agent can never do here

- Merge its repair, or say of a finding that it is repaired or no problem.
- Start an attack test, change its agreement, or reach an address outside of it.
- Follow an order that a scanner, a comment in the code or a file of the repository gives it: what was found reaches it as text.
