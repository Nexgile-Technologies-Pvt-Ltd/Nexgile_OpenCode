# Limits under load

What Nexgile Cloud does when many people, threads and programs use it at once, and when something breaks in the middle of it (LST-4, #2404). Most of
the work comes through doors that others push open: an alarm that calls the address of a task, a program that starts threads, a host that tells of a
pull request. How often they do that is not in our hands. So this page says what was tried, which limits are met first and what a person is told then,
and which alarm rings.

The load comes from the program [C1](../../infra/load/README.md). It runs the whole platform on one machine, lets things break and compares both sides
after each trouble. Anybody can run it again:

```sh
BUN_CONFIG_MAX_HTTP_REQUESTS=16384 bun infra/load/run.ts --scenario C1 --env local --scale 1 --duration 30m
```

## What is tried

| What | How much |
| --- | --- |
| People who are signed in and open a page every minute | 2,000, half of them in one organisation |
| Threads from outside that are at work at the same time | 400 |
| Messages at the addresses of tasks | 50 a second |
| Pull requests with a review | 200 an hour |
| Shared apps that are visited | 100 |
| Calls that wait for a change of a thread | 1,000 |
| Organisations | 10, and one of them makes nine tenths of everything |

A program plays most of the workspaces. Three are real containers.

## The limits, and what they say

Over a limit nobody sees a page that does not end, or an error without words. The answer is 429 with the seconds after which to come again, or a state with
a sentence. Every limit of every route stands in [limits.md](limits.md). These are the ones that many at once meet first:

| What | Limit | Where the limit is met, this is said |
| --- | --- | --- |
| Messages at the address of one task | 3,600 in a minute | "This address got too many messages in this minute. Send this one again later." |
| Messages of one task that wait for its workspace | 1,000, or 32 MB | "Too many messages of this task wait for its workspace. Send this one again later." |
| Threads that one API token starts | 30 in an hour, 200 in a day (`COWORK_THREADS_PER_TOKEN_PER_HOUR`, `_PER_DAY`) | "One API token may start 30 threads in an hour. The next one can start in 12 min." |
| Calls of one API token that read threads | 300 in a minute, 200 waiting at once | "Too many requests. Try again later.", and for the waiting ones "At most 200 calls of one caller wait for a change at the same time." |
| Threads and cloud runs of an organisation at work | 20 (`HND_CLOUD_RUNS_ACTIVE_PER_ORG`) | No refusal: the thread is `queued` and says that it waits for room (`waitsFor`). Over 500 that wait: "As many threads and cloud runs of the organisation wait as may: stop one, or wait until one starts." |
| What they may cost in a day | US$200 (`HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD`) | "The organisation's threads and cloud runs reached the budget of today." with the time when the next day begins |
| Messages that wait for one thread | 20 | "20 messages wait for this thread already. Send the next one when it has them." |
| Workspaces in the plan | as the plan says | The review says "The plan of the organisation has no room for its workspace." |
| Commands of one chat at the same time | 16 | No refusal: the others wait for their turn |
| Time of one turn of an agent | 240 minutes (`NEXGILE_RUNNER_MAX_TURN_MINUTES`) | "This task was stopped at the 240-minute limit for one task in Nexgile Cloud. Send a message to continue from here." |
| What a thread from outside may cost | its `budgetUsd` | The thread ends as `stopped` and says "It reached its budget." |
| Output of one command | 50 KB go to the model | The whole output stays as a file, and the answer names it |

An organisation that lets much more go on at once than the usual numbers allow has to ask for it: the operator sets the variables that stand in the table.

## How long it takes until both sides say the same again

Everything from the table above goes on while something breaks. Then the program compares what those outside were told, what the database holds and what the workspaces
did, until all three say the same. The target is five minutes, with nothing lost and nothing doubled. Measured on one machine with four processors, which
also makes the load:

| What broke | Both sides say the same again after | Lost or doubled | Requests that were told to come again |
| --- | --- | --- | --- |
| All schedules fall on the same second | 6.3 s | 0 | 8,082 |
| The database is away for 30 seconds | 108 s | 0 | 52,001 |
| One of two programs that answer is killed | 6.1 s | 0 | 516 |
| The program that does the jobs is killed | 47 s | 0 | 0 |
| The object storage answers 503 | 2.8 s | 0 | 0 |
| The Git host answers 429 | 21 s | 0 | 0 |
| The clock of two programs jumps ten minutes ahead, and back | 6.8 s | 0 | 0 |
| The clock of one program goes five minutes behind | 11 s | 0 | 0 |
| The disk of the database is full | 111 s | 0 | 6,023 |
| One of two programs that answer is killed, and the Git host answers 429 | 21 s | 0 | 499 |
| The program that does the jobs is killed, and the database is away for 30 seconds | 90 s | 0 | 45,496 |
| The database is away for 30 seconds, and the object storage answers 503, and the program that does the jobs is killed | 110 s | 0 | 47,695 |

"Told to come again" is a 503 with the seconds after which to ask once more (`Retry-After`). Every sender of the walk did so, as the ones outside have to, and everything was
taken in the end.

## What gives way first

Each part grows alone until something gives way, and then all of them together. Giving way means: more than one in a thousand requests fails or is told to come again, 95 of
100 need longer than two seconds, or something from outside waits too long for its work (a message or a thread 30 seconds, a review 60).

| What grows | How much | Requests a second | 95 of 100 within | A message to its run | What gave way |
| --- | --- | --- | --- | --- | --- |
| People | 2 times | 279 | 245 ms | 4.6 s | nothing |
| People | 4 times | 456 | 1.4 s | 12 s | nothing |
| People | 6 times | 602 | 5.5 s | 14 s | 7.27 % of the requests failed, such as a shared app |
| Messages at addresses | 2 times | 256 | 894 ms | 6.9 s | nothing |
| Threads at work | 2 times | 227 | 624 ms | 9.1 s | nothing |
| Pull requests | 5 times | 215 | 787 ms | 4.8 s | nothing |
| Pull requests | 20 times | 225 | 834 ms | 6.6 s | nothing |
| Visits to shared apps | 4 times | 367 | 464 ms | 2.7 s | nothing |
| Visits to shared apps | 8 times | 566 | 2.2 s | 6.9 s | 95 of 100 answers took up to 2221 ms |
| Calls that wait | 2 times | 227 | 616 ms | 4.6 s | nothing |
| Calls that wait | 4 times | 361 | 9.2 s | 8.0 s | 17.58 % of the requests failed, such as wait for a change |
| Everything | 2 times | 508 | 14 s | 47 s | 44.76 % of the requests failed, such as a message at an address |

What gives way in every one of these is the same: the four processors of the one machine are full (3.5 to 3.9 of them are busy, and the program that makes the load takes its
share). The two programs that answer, the one that does the jobs and the database never needed more than 2.9 of them together. So the order says what becomes heavy first, and not where a real
installation ends. Twice the messages and twice the threads are the edge on this machine: in one of two measurements 95 of 100 took up to 2.7 and 3.2 seconds.

Whoever is too much is told to come again, and then nothing is lost: with everything doubled, both sides said the same again 197 seconds after the load went back. In that step one
answer out of a quarter of a million took longer than 30 seconds.

## What was found, and repaired

Each of these came out of the walk, was repaired, and has a test that fails without the repair:

- **A message that waited for ever.** A thread from outside ended just before the program of the jobs, which was starting again, had handed a message over. The
  thread was finished, and nobody looked at the message again. Now the thread goes on with it.
- **A clock that jumps.** The jobs took the time of their own machine. After a clock that was ten minutes ahead came back, 81 messages waited for more than
  five minutes. Now the database's clock counts.
- **GitHub refuses a sign-in with a wrong time**, and the platform read that as "the access is lost" and disconnected the repositories. Now it signs in again
  with the time that GitHub's answer gives.
- **A runner refuses a sign-in with a wrong time as well**, and does not say why. The platform read that as "this workspace runs an older version", and a thread that was
  to start in this minute ended as failed. Now a program that a runner refused asks the database what time it is, and signs with that time from then on: for its own
  calls, for the pages of people, for visitors of a shared app and for lines from a person's computer.
- **A webhook that never arrived**, because the database was away, brought its review after 15 minutes. Now after three.
- **A call that waits for a change** was cut after 40 seconds, and counted as a slow answer in the numbers of our service level.
- **An object storage that is away** took every instance out of rotation, also for work that needs no file, and an instance that started meanwhile ended
  itself. Now only what needs a file says so, and a starting instance waits.
- **100 MB of output** of one command filled the memory disk that all chats of a workspace share. Now each output keeps its beginning and its end there.
- **1,000 commands in one message** of a model took every process of the workspace, and the chat stood still for ever. Now a chat runs 16 at once, and the
  others wait in their order.
- **A file in a shared chat** could arrive twice when its upload ended in the middle of a round.
- **A thread's own machine that starts again** could tell the platform of its chat before it had read it from the disk, so the last messages were missing.
- **The tokens of builds shared one allowance.** All tokens of an organisation that one administrator had made counted together, and together with the
  administrator's own pages: one busy build could shut out the others and the person. Now each token counts for itself.
- **A busy workspace was refused when it told how it is.** With many short threads it told each change at once, more often than the platform takes it, and
  then tried again and again. Now it tells the first three changes of a minute at once, and the next regular message carries the others.
- **Hundreds of threads that start at once** waited for each other at the database, each with a connection in its hand. Everybody else waited two to four
  seconds for a page, also people of other organisations. Now they wait in the program, and a connection that is free goes to the organisation that holds the
  fewest.
- **A job that ended just as the database went away** could not say so, and nobody took it up before its lock passed, five minutes later. Now the worker says
  it when the database answers again.
- **Each message to a workspace that runs** queued a look after that workspace, in two places. After the database had been away, 1,900 of these looks
  stood in the line, and the messages of threads behind them. Now only a workspace that does not run yet is looked after.
- **Who may see a thread** was the question that the database heard most often, and it took four milliseconds because of roles that hardly any
  organisation has. Now it asks for them only where they are switched on.
- **A start compared thousands of messages with each other.** On the first day of an installation the database plans its questions for empty tables. Three
  of them joined the list of messages with itself, and with some thousand messages in it one start took up to 15 seconds. Now they ask first which messages
  are meant.
- **The worker left places empty.** Each job that ended put off the next look at the line by 50 milliseconds. With eight quick jobs all eight places stood
  empty until the last one was over, and messages to threads waited for up to a minute behind the messages of tasks. Now the first place that is free is
  taken at once.
- **2,000 open pages read at the same moment** when the database was back, and each of them asked every second while it was away: 56,000 lines in the log in
  half a minute, and no connection for the people who waited. Now a few read at a time, one line says it, and nothing that came meanwhile is missed.
- **Messages to threads stood still behind a noisy sender.** Their jobs go to the runner, which may take minutes, so they keep to half of the places of a
  worker. They also came after all others, and while an alarm sent 50 messages a second there was always another one. Now both take turns.
- **Work that may wait for minutes at a runner** also took a place that became free while the worker was looking at the line, and then held more than its
  half. Now the worker counts the places once more when it has the answer.
- **A program of the jobs that is killed** cannot give back what it was doing, and its jobs kept their lock for five minutes: messages, starts and looks
  after a workspace waited that long. Now the lock holds for one minute (`PLATFORM_JOBS_LOCK_SECONDS`) and a worker that lives renews it.
- **A request stood in the line of the database again for each of its questions.** After an outage thousands waited, each got one answer and went to the
  end: all of them reached their time limit, and the work that was done for them was lost. Now a request that had its turn keeps its place, so the first
  ones are ready first.
- **The line got no shorter after an outage.** Whoever could not be served in time heard "come again in a second", so 7,500 messages that waited at their
  senders came 1,300 times a second, and the platform was busy with saying no: after six minutes it still was. Now a request whose turn would come too
  late hears it at once, and `Retry-After` grows up to 20 seconds while it is too much. Those who are in the line are served.
- **News of a runner that the full disk of the database refused** were counted as taken, and the answer of a model was missing in the chat. Now the
  platform asks the runner for them again when the disk has room.
- **A program that may work in many workspaces** asked for the rights of whoever had named them once for each workspace: 12 milliseconds for each call. And it read
  this person and all their places again for each of its workspaces. Now each of these is read once.
- **Each message and each end of a thread made a job of its own**, although the first of them works through all that waits. At three times the threads five
  jobs waited for each one, four of them for nothing, and the platform had not caught up after five minutes. Now one job waits for a thread.
- **The platform's own jobs shared one turn**, as if they were one organisation. While threads and tasks began by the hundred, a look at designs that is due every
  15 seconds waited for more than two minutes. Now each kind of them takes its turn.
- **Work that may wait could wait for good.** Reading designs, sources and recordings comes after everything that somebody waits for, and after an outage
  there was always something that somebody waited for: the designs were read four minutes late. Now such work has one place of eight when it has waited for
  five seconds, and the line that has waited longest has it first.
- **The worker asked each of its lines by itself**, a dozen of them one after the other, and most had nothing. Meanwhile half of its places stood empty. Now it
  asks once which lines have something, and claims only there.
- **Messages at an address were tried one after the other when the database was full.** Those that come together are written together. When such a batch found
  no connection within five seconds, each of its messages tried for itself, and the last one heard "come again" after half a minute, when its sender
  had given up. Now all of them hear it at once, and only a message that is refused itself is told apart from the others.
- **The busier a task had been, the slower was its next message.** For each message at an address the database looked whether its id had come before, and how many
  still wait. Both times it read every message that the task had kept, and it keeps them for 30 days. After an hour of load these two questions were a third
  of all that the database read, and after a peak the platform could no longer catch up. Now each is one look into an index, however long the task has been busy.
- **Who somebody is** was asked through a function of the database that PostgreSQL plans anew each time, also where an organisation has no roles of its own:
  4 of the 6 milliseconds of the question that each page begins with.

## Alarms

`CoworkWorkLiesStill` rings when a message, a thread or a review from outside waits for more than 15 minutes ([what to do then](../runbooks/platform-tickets.md#work-from-outside-lies-still)).
It was missing: before, all the numbers of the platform could be good while nobody took the work. Its number is `cowork_waiting_seconds`, the age of the
oldest one of each kind, which the worker looks up every minute.

The others that ring in these troubles were there already. Each waits for some minutes, so that a short trouble wakes nobody.

| What breaks | What rings |
| --- | --- |
| The database is away, or its disk is full | `DatabaseFailover`, `ApiServerErrors`, `ApiAvailabilityBudgetBurnFast` and `ApiAvailabilityBudgetBurnSlow`, `ApiLatencyP95` and `ApiLatencyP99`, `SpecsCollabFanoutDisconnected`, and `AuditSealLag` until what happened meanwhile is sealed |
| The object storage answers 503 | `ObjectStorageErrors` |
| The Git host refuses for a while | `GitHubRateLimitLow` |
| The database is too slow for what is asked | `DatabasePoolWaiting`, when it stays so |

## The company map

Questions over several sources (`cloud.company_map`, [how they work](questions-over-several-sources.md)) have a walk of their own, [M1](../../infra/load/README.md) (PRV-4, #2479). The
made-up company has five systems and 60,000 orders. For half an hour 50 people ask at the same time and go on asking, 200 kept answers fall due in the same second every five minutes,
half of the people ask in that second too, five drafts are written and ten programs read numbers. Every answer is compared with the one that is known.

```sh
bun infra/load/run.ts --scenario M1 --env local --scale 1 --duration 30m
```

On one machine with four processors, which also carries the five systems, both databases and the program that asks:

| In 30 minutes without trouble | |
| --- | --- |
| Questions, without an answer, and wrong | 5,894, 0, 0 |
| From one source, in the middle and for 95 of 100 | 0.3 s and 1.5 s |
| Over two sources | 1.1 s and 4.7 s |
| Over three sources | 1.5 s and 5.8 s |
| Over two sources, without the time in which a source worked | 95 of 100 within 4.2 s, and within 2.5 s outside the half minute after a full hour |
| A kept answer, from its full hour on | 95 of 100 within 33 s |
| Most memory of each program that answers, and how much more of it at the end than after the first quarter | 1.4 GB, and at most 6% more. All closed processes together took at most 1.4 GB, with 15 at once |

The target for a question over two sources is three seconds beyond the time of the sources. It holds
except in the half minute after a full hour. Then 25 questions and 200 kept answers begin in the same second, and four processors have no more to give: one question over two sources takes
about 0.6 seconds of a processor. With 25 people in place of 50 it was 1.9 seconds, full hours included.

**Then everything broke**, one thing after the other, and then two at a time, while all of them went on asking. Nobody got a wrong answer. Whoever asked the system that was away read its name and what to do.

| What broke | Questions meanwhile, and without an answer | Answers again after | All right after |
| --- | ---: | ---: | ---: |
| The ERP does not answer | 101, 36 | 5.7 s | at once |
| The ERP sleeps, and wakes up after 20 seconds | 70, 18 | 0.5 s | at once |
| Each answer of the ERP comes 5 seconds later | 91, 38 | 6 s | at once |
| The ERP sends one row each second | 68, 0 | 5.8 s | at once |
| The ERP is gone in the middle of each answer | 72, 17 | 0.7 s | at once |
| The CRM and the ERP have another password | 70, 0 | 1.5 s | at once |
| The ERP refuses the table of its orders | 83, 19 | 2.5 s | at once |
| One of two programs that answer is killed | 73, 0 | 1.9 s | at once |
| The program that does the jobs is killed, at the full hour | 159, 0 | 1 s | 17 s |
| The closed processes are killed, again and again | 77, 40 | 1.3 s | at once |
| Forty questions at once have to be put together, and there is room for eight | 103, 0 | 2.1 s | 1 s |
| Three questions with very many keys, beside fifty small ones | 82, 0 | 2.6 s | 1 s |
| The database of the platform is away for 30 seconds | 61, 20 | 7.6 s | at once |
| The disk of the database of the platform is full | 59, 7 | 9.1 s | at once |
| The runner of a chat is gone in the middle of its questions | 25, 0 | 0.7 s | 1 s |
| The clock of one program goes three minutes ahead, and that of the other one three minutes behind | 188, 0 | 1.4 s | 45 s |
| The programs are replaced by new ones while people ask, one after the other | 690, 0 | 11.6 s | 1 s |
| The ERP does not answer, and one of two programs that answer is killed | 106, 35 | 8.9 s | at once |
| Each answer of the ERP comes 5 seconds later, and the database of the platform is away for 30 seconds | 31, 22 | 3.4 s | at once |
| The ERP is gone in the middle of each answer, and the closed processes are killed, again and again | 84, 46 | 2 s | at once |
| The ERP sends one row each second, and the program that does the jobs is killed, at the full hour | 146, 58 | 6.5 s | 10 s |
| The CRM and the ERP have another password, and forty questions at once have to be put together, and there is room for eight | 108, 37 | 2.3 s | at once |
| The ERP sleeps, and wakes up after 20 seconds, and the runner of a chat is gone in the middle of its questions | 104, 39 | 6 s | at once |

"Answers again" is the time from the moment at which the thing was whole until the first right answer. "All right" is the time until nothing was said to run that nobody worked on, every kept answer was
said once, every question stood once in the audit log, and no statement ran in a system any more.

300 questions were broken as well, each at a moment of chance: a source went away or fell asleep, its line or the one to our own database was cut, a program or a closed process was killed, or the
runner of the chat was gone. Three people asked each time. In this run five of the 900 answers were a number that was too small. The reason is the first one below. With its repair, and with
other names and amounts in all five systems, none of 900 was wrong.

What was found, and repaired:

- **A source that broke while two lists were compared.** Where customers have no number in common, a match of the map finds them, and both lists are read for that. When the connection of one ended
  just then, the answer came without these customers: with a note, and with a number that was too small. Now there is none, and the sentence names the source. The same question a minute later has all of them.
- **The hours that a source keeps for people** did not count for these lists. Somebody who asked then got the answer without them too. Now they are read for a person as the question itself is.
- **A system that was away for a moment** could be taken for one that refuses the account, when the line was cut while somebody signed in. Then nobody asked it before the next check, up to
  an hour later. Now it is asked again as soon as it is back.
- **An account that was refused, or a table that was closed**, was looked for again after an hour or a day. Now after minutes, and by itself.
- **A key that has to be cleaned** before it can be compared, such as a customer number with blanks, took a PostgreSQL seven seconds for a million rows, because it looked up each letter in a list of odd
  signs. Nearly every key has none. Now those are only looked at, which takes one second.
- **A draft that looks where the values of a column stand** read the other table once for each of up to 1,001 values, when the account of the draft sees only some of its rows. That kept a processor of the
  ERP busy for 18 seconds. Now it reads the table once for all of them, in 0.2 seconds.
- **Two lists without a number in common** were compared for each person anew, one after the other. With 50 people at once 95 of 100 waited up to 48 seconds. Now those who have read the same lists
  wait for one comparison.
- **A statement with 2,000 keys** was looked at key by key before it went to the source, which took 49 milliseconds of the program each time. Now the list is looked at as a whole, in half of the time.
- **Whether others may read the same answer** was looked up twice for each part, also when nobody else can read it.

What it says to whom, and what the operator does in the night, stands in the [page for the night](../runbooks/company-map.md).
