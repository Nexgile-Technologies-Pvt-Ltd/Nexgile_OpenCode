# The long walks of Cowork

A long walk is a test that goes through a whole day as people have one, from its beginning until everything is thrown away. Each part has its own tests; a walk
shows that the parts work together, how long each takes, and that nothing stays behind. It writes a page with its numbers.

| Walk | File | What happens |
| --- | --- | --- |
| From a message outside to a merged pull request | `apps/web/e2e/walks/outside-to-merge.nightly.e2e.ts` | [Below](#from-a-message-outside-to-a-merged-pull-request) |
| A day with the machines | `apps/web/e2e/walks/machine-day.nightly.e2e.ts` | [Below](#a-day-with-the-machines) |
| A company sets its rules, and everybody tries to get around them | `apps/web/e2e/walks/strict-company.e2e.ts` | [Doors and rules](../security/doors-and-rules.md#the-long-walk) |
| The same day where machines are rented | `apps/platform-api/test/machine-day.integration.ts` | The platform with its own adapter, against the doubles of Fly.io and of a Kubernetes cluster |

## From a message outside to a merged pull request

The same story through three doors: a message in a channel of Slack, a ticket of Jira, and a call to the API.

1. Somebody asks for a small change where they are. The workspace sleeps at that moment.
2. An agent works on [a machine of its own](working-in-a-workspace.md#threads-on-machines-of-their-own) and opens the pull request in the name of who asked.
   From the message until then it may take six minutes.
3. The [automatic review](automatic-review.md) finds one thing. A check of the repository is red. A colleague opens [the preview](previews.md) from the address
   in the pull request and writes at a button what they see.
4. All three reach the agent by themselves. It repairs them, the check is green, and the review has nothing left to say.
5. A person reads the pull request on its page and merges it. Where the work was asked for, the answers can be read.

Each step says how long it took and what the models cost in it, with made-up prices.

After the plain rounds the page has:

- **One round while three die.** A machine, the platform and the Git host each end once, before a step that chance picks. The page says which step.
- **Trouble.** The workspace goes to sleep by itself in the middle, and wakes for the report. The host is away for a minute. Who asked loses the workspace: the work stops, and there is no pull
  request. Their budget ends: the work waits, and goes on when there is more.
- **Somebody who may not.** They hear it at the door. No thread begins, and the workspace sleeps on.

A test of its own lets two stories run at once in one repository, and a second organisation beside them, which sees nothing of the first.

```sh
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
(cd apps/web && NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_REUSE_STACK=1 NEXGILE_WALK_ROUNDS=3 NEXGILE_E2E_PICTURES=/tmp/walk bun run test:walk outside-to-merge)
```

With `NEXGILE_WALK_PLAIN=1` the rounds run alone. `NEXGILE_WALK_STOPS='the merge,the preview,the merge'` lets the machine, the platform and the Git host die
before these steps, to go through a round again that went wrong. While the host is away its process is halted, so nothing else may use the stack meanwhile. The model is a
program that answers what the story needs (`apps/web/e2e/walks/story-model.ts`).

The steps are in `apps/web/e2e/walks/story.ts`, because they are walked in a second place too: [in an installation for one customer](single-customer.md#the-walk), in a closed network.

## A day with the machines

1. An [environment](environments.md) is described and built: a database that is filled, a package, a test.
2. A workspace starts from it, and the test passes in it at once.
3. Five threads start together, each [on a machine of its own](working-in-a-workspace.md#threads-on-machines-of-their-own). Two of them use [a database](databases-in-a-workspace.md), one builds an image and
   runs a container, one opens a program with a window on [the screen](screen.md), one runs the tests.
4. The workspace goes to sleep while they still work, and is woken. All five end with a pull request; nothing is lost and nothing is done twice.
5. Everything is thrown away. What would stay for some days, such as the disk of a deleted workspace, is brought forward.

During the whole of it each machine tries to reach the ports of every other one. It may reach none.

At the end the walk counts what is left: containers, disks, copies of disks, networks and images in Docker, and the rows of the organisation that stand for a
machine, a disk, a copy or a build, or for work that waits for one. Each has to be 0.

There are two more:

- **With everything in its way.** A build finds its disk full and another one fails, while the last good version stays. The image of the machines is away during a
  start. Two people work in a workspace of the smallest size. While the threads work, one of their machines and the workspace are killed and the platform begins
  anew.
- **On a connected machine** ([own-machines.md](own-machines.md)). What such a machine has not is on the page as left out, with the reason.

### How to run it

It needs the [local stack](local-stack.md) with real workspace containers and about 12 GB of memory. It counts what Docker has, so nothing else may start
workspaces on the same computer meanwhile.

```sh
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
(cd apps/web && NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_REUSE_STACK=1 NEXGILE_WALK_ROUNDS=3 NEXGILE_E2E_PICTURES=/tmp/walk bun run test:walk machine-day)
```

`NEXGILE_WALK_ROUNDS` says how many times in a row (1 without it). `NEXGILE_E2E_PICTURES` is the folder of the pages, such as `machine-day.html`, and of the same
numbers as JSON. The workflow `cowork-walks.yml` runs all of it every night.

With the doubles, which need only PostgreSQL:

```sh
TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres bun run test:platform test/machine-day
```

### To add a step or a walk

`apps/web/e2e/walks/walk.ts` is the frame. `walk.step({ what, task, goalSeconds }, …)` measures a step, `walk.leaveOut` puts one on the page that is not possible
yet, `walk.fact` adds a number beside the times, `walk.also` tries something more and lets the walk go on when it goes wrong, `walk.picture` puts what somebody
sees on the page, `walk.counted` takes what was left behind, and `walk.write` writes the page. `wrongIn(walk.rounds, walk.tried)` names what
took longer than its goal and what was left. The page has the look of the one that the load test of Cowork writes (`infra/load/cowork/page.ts`).
