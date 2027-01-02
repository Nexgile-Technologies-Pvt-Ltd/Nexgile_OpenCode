# Operator: run agents

You install agents, watch them and stop them. You work in the Console. Many things here can also be done at a terminal: [the command line](../command-line.md#ask-a-runtime).

**You need:** the role **Operator** in the area. An administrator gives it to you on the page **People and keys**, after you have signed in once.

## Install and activate a release

1. Open **Releases**. Under **New in Studio** stands what your company has released. Press **Install … from Studio**. Without a line to Studio, choose the file that the reviewer gave you.
2. Open the installed release. It says who signed it, what its tests say, and what it does that the active one does not.
3. Is something missing, such as a connection or a model? It stands there with its name, and the name leads to the form for it, which asks for no more than the release needs. An administrator fills it in and comes back from there. What has no page of its own goes into the [settings](../runtime.md#settings).
4. Press **Activate …**, write why, and confirm. New cases take it from this moment on. Open cases stay with the version with which they began.

Something is wrong with the new version? **Step back to …** beside the active release takes the one before it, in one click and one confirmation.

More: [Releases in the Runtime](../releases.md).

## Before an agent works for the first time

An agent that calls a business system needs somebody who answers for it. Until then it is refused every call, and the page **Problems** says so. An **administrator** does this once, on the page **People and keys**, under **Who answers for agents, and what they may use**:

1. Press **Give access** beside the agent. The workflow stands there too, when it calls a system itself.
2. Choose who answers for it: a person who has signed in once and has a role here.
3. Choose the last day, a year from now at most, and for each system the connection whose account it uses.

A program that starts cases, such as the one that reads your mailbox, gets a key there too: **Make an access key**, with the role **Builder**. The key is shown once. Whoever made it cannot approve what is started with it, so let somebody make it who is not the approver.

## The same work for a whole table

Somebody gives you a list of 300 orders, and the same workflow shall run for each of them. This needs the part **A run for each line of a table**, which an administrator turns on.

1. Open **Starts**, press **Start** at the workflow, and then **For each line of a table**.
2. Choose the Excel file, or paste the cells that you have copied. Look whether each field comes from the right column.
3. Read under **What would begin** how many runs would begin and which lines do not fit. Put them right there, or leave them out.
4. Let a few begin first, and press **Start … runs**. Look at these runs, and then press **Go on** on the page of the list.

The page of the list says at any time what came of each line, and gives you the table back. When ten runs fail one after the other, the list waits for you.

More: [A run for each line of a table](../start-lists.md).

## Every morning

Open **Problems**. Each line says what is wrong and leads to the place.

| It says | You do |
| --- | --- |
| Runs that hang, or that failed | Open the run. The system's own words stand beside the step. Repair the cause, then press **Try the step again**. What was done stays done |
| Many runs that failed | A system was away. When it is back, press **Let many of them go on at once**. They stand there by their cause: take out what somebody has done by hand in the meantime, and let the others go on with one reason |
| Results that nobody knows | See below |
| Systems keep something else | A system has cut a text, or changed a number or a day, and said "done". Open the list: beside each field stands what to change. Tell whoever looks after the package or the system, and press **It is put right** when the system was changed ([more](../kept-otherwise.md)) |
| A model that has not answered for a while | Ask its vendor. When another model does its work, the entry says so. Else the cases that need it wait, and go on by themselves when it answers again |
| A model that is not set up, is gone, has no price, or whose key is refused | Tell the administrator. The cases that need it wait, and go on by themselves when it is repaired |
| A model in a list has no good test, or lacks a label that an agent asks for | Tell the administrator. The page **Models** says which one, and what is missing |
| The settings do not have what a release needs | The same: a connection or a model is missing in the settings, and the cases wait there |
| Changed sources, changed tools | The owner of the entry looks at it, not you. Until then the agent does without it |
| A release was taken back | Nothing new starts with it. Install another one, or step back |
| Studio does not hear this Runtime any more | Agents work on. Tell the administrator |

**Cost** shows what the models cost, by day, agent and workflow.

## What ends in the course of a year

What somebody has agreed to ends one day, so that somebody agrees to it again. You read it on **Problems** 14 days before. Do it in these days, and no case notices:

| What ends | After that | What to do before |
| --- | --- | --- |
| Who answers for an agent or a workflow | It pauses, and its cases wait | An administrator gives it a new last day on the page **People and keys** |
| An entry of the business map | Each step that needs it fails, also in open cases | Its owner gets an email too. They name a later day, and you activate the new version. Open cases go on with it when nothing else in the entry is different |
| An access key | Each call with it is refused | An administrator makes a new one, gives it to whoever uses it, and takes the old one back |
| The key with which releases are signed | What is installed goes on. Nothing new that it has signed can be installed | An administrator writes [another key](../releases.md#when-the-time-of-a-key-ends) beside it into the settings |
| A document that agents decide with | No agent decides with it | Nothing: its owner gets the email. You read it only when nobody has the role of the owner |

The tests of a release count for 90 days. Then it goes on, and you read that they should run again.

A line goes away by itself when it is done. What you have noted and what is still so after 90 days comes back.

## A result that nobody knows

An action was sent, and the business system did not say whether it happened. The Runtime has asked again for as long as the package allows, and it does not send it a second time. Somebody has to look:

1. Open **Inbox**, then **Nobody knows how … action ended**.
2. Open the business system itself and search for what was sent. The page shows the values and the number with which the system got it.
3. Say **It happened**, **It did not happen** or **I cannot tell**. Write where you looked and what you saw.

After "It did not happen" it can be sent again. If you are wrong, it happens twice, so say "I cannot tell" when you are not sure.

In the same list stands **It was done, and something else stands there**: the system has changed money, a day or a number on the way. The page shows what was sent beside what stands there. Put it right in the system, and press **I have taken note**.

## What agents remember

An agent can keep something from one case for the next one, such as how a customer wants to get letters. Open **Memory** and search by the number of the customer. Is an entry wrong? Press **Correct** or **Delete** and say why. Does a customer want that you forget them? Press **Delete everything**, once for each agent that is in the list. The record of their cases is another matter, and an administrator deletes it. More: [What agents remember](../memory.md).

## Stop

The red button **Stop** stands on every page about agents, releases, runs, cost and problems.

1. Press it, and choose what: this run, the agent, one tool, one workflow, or the whole area.
2. **Pause** lets everything wait where it is. **End the open runs** cannot be taken back: what a run has booked or sent until then stays there, and nobody does the rest. The window says how many runs that concerns.
3. Write why, and press **Stop now**. It holds from this moment.

An action that is at a business system at this moment comes to its end there, and the page says how it ended. **Let it go on** takes the stop away. Somebody else has set one too? Then both have to go.

Does the stop hold for more than some hours? The time of the cases goes on while they wait. Press the number beside the stop: there you let some go first, give others their whole time again, or say that somebody has done one by hand. What to do on each day: [while the agent is stopped](when-an-agent-gets-worse.md#operator-while-the-agent-is-stopped).

The Console does not answer? Whoever may use the server can stop everything with one command, also when the Runtime is down. Print it and put it where you find it at night: [Stop agents](../stops.md).

## Take an action back

Open the run, and below the action press **Can this be taken back?** The page says what takes it back, with the values, or why it cannot be. It happens once. For some actions another person has to agree first.

## Something else came for a case

A customer wrote a second time about the same invoice, with another amount. The case has its run already, so no second one began.

1. Open **Problems**. Under **Came later for a case** stands how many there are. Press **Read what came**.
2. Open a run. **Came later for this case** says what is different from what the run has.
3. Is the run right all the same? Press **I have read it**. Your name stands in the record, and a run that waited goes on.
4. Is the new letter right? Stop the run if it is still open, or take back what it did. Then start the case with the right values.

A yes in the inbox says that you have read it, too. More: [a second letter about the same case](../came-again.md).

## A run ended in the middle

It failed, or somebody ended it, and a part of its work stands in other systems: the invoice is booked, and the letter was never sent.

1. Open **Problems**. Under **Half done in other systems** stands how many there are. Press **Look at what is left to do**. The way beside a stop, **Show these runs**, leads to those that this stop has ended.
2. Open a run. **What stands in other systems** says what it did, the last one first, and what it did not do any more.
3. Decide: let the failed step go again, take back what it did from the top, or do the rest by hand.
4. Have you done the rest by hand, or does nobody need it? Press **Nothing is left to do here …** and write why. The run leaves the list, and no step of it is done a second time. For many at once, tick them in the list.

When the list is empty, nothing is left half done. More: [a run that ends in the middle](../stops.md#a-run-that-ends-in-the-middle).

## Many cases went wrong in the same way

Open **Runs**, choose the days and the agent, and press **Recheck these runs**. You and those who know the cases look at each of them once and say what came of it, and nobody gets one that somebody else has open. Nothing is changed by itself. More: [look again at what is done](when-an-agent-gets-worse.md#operator-look-again-at-what-is-done).

## What you do not see and cannot do

- You see the values of a case, but not what was read with another person's own access.
- You do not approve because you are an operator. Approving is a role of its own.
- Studio cannot install, activate or stop anything for you, and it reads nothing of your cases.

Setting it up is another page: [Install the Runtime](../install.md), [Connect it with Studio](../connect-studio.md), [Bring it back from a backup](../restore.md).
