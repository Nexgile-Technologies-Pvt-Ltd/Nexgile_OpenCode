# When an agent gets worse

An agent that did well for months can be wrong from one day to the next: a form looks different, a system answers in another way, customers ask something new. This page is the way from the first message to the repair, and to the last case that went wrong meanwhile, for the people who walk it together. The repair takes a day or two.

**You need:** a [judge](../quality.md#what-is-judged) that looks at the work of the agent each night, an [alert](../alerts.md) for what it finds, and in Studio [the look that begins by itself](../improve.md#it-begins-by-itself), switched on for the agent under **Looks that begin by themselves**. Without them you hear of it from a customer.

| Who | Where | Does |
| --- | --- | --- |
| Operator | Console | Takes the message, looks how bad it is, has more runs judged. Later: looks again at what is done, with those who know the cases |
| Builder | Studio | Reads the finding, takes the repair over, brings it to the real work |
| Head of the unit | Studio | Says yes to the release, and sees whether it helped |

## Operator: take it

1. Open the link in the message. The page says what the judge found, in how many runs, since when, and who was told.
2. Press **I take it**. Until somebody does, everybody with your role hears of it again after four hours. So nothing is forgotten when one of you is on leave.
3. Is it dangerous to go on? Press **Stop** for the agent. Its cases wait, and those of others go on. From then on somebody has to [look at what waits](#operator-while-the-agent-is-stopped). Or [step back](operator.md#install-and-activate-a-release) to the release before, when the new one brought the mistake.
4. Open **Quality**. The chart shows the day on which it began. Did a release come on that day? Then look there first. If not, something outside has changed.
5. Read three or four runs below the chart, the worst first. The judge says of each what is wrong.

**How many are it really?** The sample of each night is small. Press **Choose runs to judge**, take the days since it began and a few before, and let up to 500 be judged now. The page says before what that costs. In the end it says how often each result came, and which reasons were the same.

**Make tests of these …** turns the runs of the round into tests with made-up names, numbers and dates. Choose **By lot**, so that good runs are among them too: a repair should not break them. You read ten, a colleague reads ten others, and then the set goes to Studio.

## Operator: while the agent is stopped

A repair takes a day or two, and the customers go on writing. Each new case is taken and waits, so nothing is lost. But the time of each case goes on: when a letter has to be answered within two days, and the agent is stopped for three, the first letters run out of time, and then nobody answers them.

**The first day.**

1. When you press **Stop**, choose **Pause**. Write a reason that helps those who wait: people read it beside each case, and whoever wants to write to the agent or to open a form for its work reads that it is stopped before they begin. Your reason does not stand there, only until when, if the stop has an end.
2. Open **Agents**. Beside the stop stands how many cases wait. Press the number. The page **Cases at a stop** has the oldest first, and says until when each one has time.
3. Agree who looks at this page each morning. A day before the first case runs out of time, all operators get a notice and an email.
4. Tell those who send the cases, such as the shop or the service desk, that answers come later. The Runtime tells nobody outside by itself.

**Meanwhile.**

| What you see | What you do |
| --- | --- |
| A case that cannot wait, and the agent would do it wrong | Somebody does it by hand in the other system. Choose it, press **Done by hand…**, and write what was done and by whom. It ends, and the agent does not do it a second time |
| A case that cannot wait, and the agent would do it right | Choose it, press **Let it go on…** and **Now, before the others**. The stop goes on holding all others |
| Many whose time is over tomorrow, and the repair is not there yet | Choose them, press **Let them go on…** and **They wait on, with their whole time again** |
| Some under **Time was over** | They have ended, and nobody did their work. Choose them and press **Let them begin again…**, or do them by hand |

**The last day.**

1. The release with the repair is there, and [you have activated it](operator.md#install-and-activate-a-release). New cases take it. Those that wait began with the old one, and the page says how many.
2. Let a few go first. Choose five or ten of different kinds, press **Let them go on…**, and choose **With version …, which new cases take** and **Now, before the others**. Look at what comes out.
3. Is something in a case too old by now, such as an offer that held until yesterday? Do that one by hand. The agent knows the date of today, but it writes as if the letter had just come, unless its instructions say what to do with an old one.
4. Press **Let it go on** beside the stop. The dialog asks with which version the waiting cases go on. After a repair that is the version of today: each goes on from the step at which it waits, and what was done before is not done again. Open conversations go on with it too, from the next question on, and a question that somebody has asked during the stop gets its answer from it. They do not have to ask again.
5. All of them go on now. 300 cases come to the other systems at once, as on a very busy morning, and no faster than [each connection lets them](../gateway.md#when-a-system-takes-no-more-calls). Is that too much for a system, or for those who approve? Let 20 go first, and then the next 20, before you take the stop away. A workflow can also [let in only some at once](../starts.md#limits-and-the-line).
6. Does **Agents** say that cases still wait at a stop that is taken away? They do not fit to the version of today, for example because the workflow has another step now. Open the page and decide about each: with the old version, or by hand.
7. Look at **Time was over** once more. What stands there is work that nobody has done.

A stop because the *other system* was down is easier: nothing was wrong with the agent, so everything goes on with the version that it began with. More: [cases that wait](../stops.md#cases-that-wait).

## Builder: repair it

1. Open the notice, or **Findings** on the first page of Studio. The finding says what goes wrong in plain words, in how many runs, and with which release.
2. Is somebody at it already? The page shows who looks after it. If nobody does, press **I look after it**.
3. When the finding is bad enough, a repair has been tried in the night: **Proposal, tried by itself**. Read what fell, the lines that change, and the cases before and after. It is only a proposal: nothing changes until you say so.
4. Not quite right? **Change it first** tries your own words with the same cases and tests. When something falls that was good, the page says so before anything else. Then press **No, and say why**: the next proposal reads it, and the one from the night stands there again.
5. **Take it over into a branch …** when others work on the project, or when it is protected. Two repairs can go into the same branch.
6. Under **Tests**, look at the cases that the operator sent, and take them over. From now on every version has to pass them.
7. Under **Git**, press **Bring into…** beside the branch, and do so step by step on [the way of your organisation](../ways.md), such as over a test area. Each step says what it still needs: green tests, a judge that is content, a second person.

When the branch arrives in the project, the finding is **Repaired** by itself, and says in which version.

**It is not for you to repair.** That is so when the finding says that a document, a rule or a tool is missing, or that a system fails. It says to whom it goes.

## Head of the unit: let it go to work

1. Open the release that waits. It says what is different, what the tests say, and what the cases of the operator say with the old version and with the new one.
2. Say yes, or no with a reason. Whoever wrote the change cannot be the one who approves it.
3. The operator [installs](operator.md#install-and-activate-a-release) it. New cases take it from this moment on.
4. The next morning, look at **Findings**. The finding is still **Repaired**, and the trend of the agent goes up again. **Report for a head** says how many mistakes were found and repaired, how long that took, and about how many runs have not gone wrong since.

## Operator: look again at what is done

The agent is right again. But 140 customers got the wrong refund between Monday and Friday, and nobody has told them yet. Do not wait for the release: you can begin as soon as you know what was wrong.

1. Open **Runs** and choose the days and the workflow. Narrow it further where you can, such as to the version that had the mistake, or to runs in which a refund was booked. The finding and the chart under **Quality** say when it began. Was the agent right, and something in a document wrong? Then open the document: **Which runs have read it** leads to [all that it has touched](../knowledge-bases.md#something-in-a-document-was-wrong).
2. Press **Recheck these runs**. Write what was wrong and what to look at in each of them, such as "Compare the refund with the gross amount of the invoice". Press **Begin with … runs**.
3. Send the address of the page to those who know the cases. Who has to see the amounts and letters of a case needs the role operator. Each of you presses **Look at the next run** and gets one that nobody else has open.
4. Look at what the agent did. Wrong? Open **Can this be taken back?** at the action, repeat the run with the release of today, or put it right in the other system. Nothing of that happens by itself. A repeat never books the same a second time.
5. Press what came of it: **Nothing to do**, **Put right**, or **Cannot be put right** with the reason. The next one comes by itself.
6. Did the agent go on with the mistake until the repair was there? The page says how many more runs fit by now. Press **Take in … runs**.
7. The head of the unit opens the same page and sees how many are left, and who looks at them. In the end, press **End**, and **Save as a file** for whoever asks later what was done about each case.

More about it: [look again at runs that are done](../rechecks.md).

## What happens after that

| What | What you see |
| --- | --- |
| Until the new release is there, the old one goes on with the mistake | The number of cases grows, and the finding stays **Repaired**. That is no surprise |
| A release with the repair makes the same mistake again | The same finding is **Back again**, with all of its history. Everybody who hears of findings is told |
| The release with the repair is taken back, and the old one works again | **Back again** as well, as soon as the mistake is there: nobody waits for a better release then |
| The average stays low for some days | It is that of seven days. The days before the repair are in it until they are a week old |
| The cases that are done already stay as they are | Nothing in them is changed by the repair. Somebody has to [look at them again](#operator-look-again-at-what-is-done) |
| The alert is over | Everybody who was told hears so, and how long it lasted |

## When something is not as here

| What you see | Why |
| --- | --- |
| No message came | No alert asks for what a judge finds, or the judge looks at too few runs. **Alerts** and **What is judged** say so |
| The message came, and Studio knows nothing | The line to Studio is cut, or the area does not let its work be [used](../improve.md#allow-it). Nothing is lost: the next look finds it |
| The finding has no proposal | It is not bad enough for a proposal by itself, the money of the month is used up, or no way helped. Its page says which one |
| Somebody else was faster | The page says who, and what you typed is still there |
| You may not decide about the cases | The project is protected: whoever may release it decides, or you do it on a branch |

More: [what goes wrong, and how it is repaired](../improve.md) · [look again at runs that are done](../rechecks.md) · [scores for real work](../quality.md) · [from a real case to a test](../case-tests.md) · [from one branch into another](../bring-into.md)
