# The action gateway and its ledger

Everything that an agent, a workflow or a person reads or changes in a business system goes through one function: `Gateway.act`. It asks the same checks in the same order, whatever a model says. The first check that says no ends the request. **No answer is a no:** when the policy, the ledger or the database cannot be asked, nothing is allowed.

The code is `packages/agent-runtime/src/gateway`, and the ledger is `packages/agent-runtime/src/ledger`. Nothing else may call a business system: `scripts/ci/agent-packages-scope.ts` checks who imports a connector, and `scripts/__tests__/agent-gateway.test.ts` asks the type checker who calls one. There are two other callers, both started by a person by hand. The command [`try-read`](databases.md) tries a connection and only reads. The command [`check-map`](map-checks.md#reads-and-actions) holds the business map against a system, and only reads too.

## The twelve checks

| Check | Says no when | Code |
| --- | --- | --- |
| 1. Stop | A [stop](stops.md) covers the run, the workflow, the agent, the release, the tool, the connection or the area. When a key is revoked, the open runs of its releases have such a stop | `stopped` |
| 2. Who | The release is not here any more, the agent is not in it, or the person for whom it happens has no role in the area any more | `not_valid` |
| 3. Tool | The file of the agent does not name the tool, or the agent only reads. A workflow may use the actions of its own steps | `not_named` |
| 3. Person | The connection is used with the [account of a person](person-access.md), and nobody is named. The same holds for a limit for each person, and for an action or a read that [says who the person is](package-format.md#the-person-in-an-action) | `no_person` |
| 3. Person | The action or the read has to say the email address or the name of the person, and the list of people has none of it | `person_unknown` |
| 3. Visitor | The agent is made for [people without an account](public-agents.md), and its package does not name the tool for them | `not_named` |
| 3. Access | The area does not let the agent or the workflow use the [connection](identities.md) of the tool | `no_access` |
| 3. Access | The [class of the case](classes-of-information.md), such as PROTECTED, does not let anything of it go to this system | `not_for_class` |
| 4. State | The action, its object, the read of its check or a rule that the agent decides with is not approved, is outdated, or does not hold today (in the time zone of the area). A last day of the run's own release does not count when the active one has [the same with a later day](map-watch.md#a-run-that-is-open-longer-than-an-entry-holds) | `not_approved`, `outdated` |
| 5. Input | It does not fit the schema, has a field too many, or a [check of the content](content-checks.md) refuses it. A read is also refused when a text in its input holds the character 0 or half of a character: the Runtime keeps what it asked beside [what it saw](observations.md), and its database takes no such text. The system is not asked | `bad_input`, `content` |
| 6. [Policy](policies.md) | No policy allows it, or one of them has an error. For an agent that works for a person both are asked, so it can never do more than that person | `not_allowed` |
| 6. Your company | The [Open Policy Agent](company-checks.md#an-open-policy-agent) of the area says no. It is asked about the same as the policies, after them | `not_allowed` |
| 6. Your company | It does not answer, and the area wants that nothing goes on without it | `unavailable` |
| 6. Telephone | It reaches a telephone in a country that the area does not reach, or one that costs more than an ordinary call, and [the area lets nothing go out](telephone-numbers.md#which-countries-agents-reach) there. Where it has not said so, a person is asked at check 8 | `phone_not_allowed` |
| 6. Person | Somebody whom it is about has [said no to what agents do with them](said-no.md): that no agent writes to them, or does anything about them. Or they [have died](somebody-has-died.md). Somebody who only wants that no program decides alone is a reason to ask a person (8) | `said_no` |
| 8. Approval | Somebody who would get it has had [enough messages from agents](messages-to-one.md) within 24 hours, and the rule says `refuse`. It is counted once more where the key and the amounts are taken (10), so that ten at the same moment are not ten too many | `many_messages` |
| 6. Person | For a connection with the [account of the person](person-access.md): they have taken back their access. When they have not connected it, the result is `needs_access`, and nothing is refused | `no_access` |
| 6. Writer | In this case, another agent changes this object, or the agent that asked a helper has not handed the right over to it ([teams](teams.md#one-writer)) | `not_the_writer` |
| 6. Questions of the system | A person did not want to answer what the system [asked back](mcp.md#a-server-that-asks-back), or nobody did in time. While the question is open, the result is `needs_access` | `not_answered` |
| 6. Proof | The result of the read says something about a person, and the [visitor](public-agents.md#something-about-a-person-needs-a-proof) for whom the agent works has not yet proven that it is them. The system was asked, but nobody gets the result, it stands in no record, and whether there is such an entry is said to nobody | `needs_proof` |
| 7. Key | It was done before: the first result comes back, and nothing else happens. The same key with another input is refused. [After a restore](restore.md) the business system is asked too, and what it does not show waits for an operator with the result `needs_access` | `key_reused` |
| 7. Key | Money goes out, and the same was done for [a number that reads like this one](#a-number-that-reads-like-one-that-was-done): a person is asked at check 8 | |
| 8. Approval | The package wants one, also because [several small ones are a large one together](approvals.md#a-large-amount-in-small-parts) or because it goes to [another bank account than before](approvals.md#another-bank-account-than-before), or a check of the content does, or [the last mail to this address came back](came-back.md#the-next-mail-to-the-same-address), or it is an area for tests and [somebody outside of the company would get it](only-a-test.md), or [the system itself](approvals.md#what-a-system-asks-for-by-itself), such as for a post that everybody can see, or somebody whom it is about has [said no to agents](said-no.md), or [a letter behind it says that somebody was hurt or can be, or that data is in the wrong hands](danger-in-a-letter.md), or [that somebody has died](somebody-has-died.md), which a record of a system can say too, or nobody has [finished its text](unfinished-letters.md), or [something in its text belongs to somebody else](of-somebody-else.md) or [is for colleagues](for-colleagues.md), or a day in its text [means another one by now](days-that-move.md), or a file for somebody outside [says more than its pages show](more-than-its-pages.md), or its text is [in another language](their-language.md) than the one of whoever gets it, or it names [one of several](one-of-several.md) records that fit just as well, or its values are out of [two documents of one scan](approvals.md#values-out-of-two-documents-of-one-scan), or it would change back what [somebody has changed by hand](changed-by-hand.md), or has had [many messages](messages-to-one.md) today, or the action rests on [documents](knowledge.md#before-something-is-done) that nobody has held to approved ones: the result is `waiting`. With the approval, the request begins at check 1 again | `approval_refused` |
| 8. Approval | An agent writes to an address [that nobody reads](nobody-reads-it.md), such as the `noreply@` of a form, and has not heard so yet. Or its answer to a customer goes to the colleague who has [passed their letter on](passed-on.md). It takes the address of whoever has really written, and nobody is asked before that | `nobody_reads` |
| 8. Approval | An agent names [one of several](one-of-several.md) records that fit just as well, and has not heard so yet. It can look which one is meant, and nobody is asked before that | `one_of_several` |
| 8. Approval | Something in the text of an agent [belongs to somebody else](of-somebody-else.md) than whoever gets it, such as the account of another customer, and it has not heard so yet. It can take the right one, and nobody is asked before that | `of_somebody_else` |
| 8. Approval | An agent has written "tomorrow", it goes out on another day, and the agent [has not heard so yet](days-that-move.md). It writes the day itself, and nobody is asked before that | `days_moved` |
| 8. Approval | A period, a price or a share comes out of a document that [holds on other days than the one that the case is of](which-day-counts.md), and out of nothing else, and the agent has not heard so yet. It can look what held then, and nobody is asked before that | `another_day` |
| 8. Approval | A field or a sentence says another day than [the one on which something of the case came in](came-in.md), or a letter says "too late" and something is here since an earlier day, and the agent has not heard so yet. It writes the right day, and nobody is asked before that | `came_earlier` |
| 8. Approval | An appointment is made or moved to a time at which [something else stands in the calendar](appointments.md), somebody who is invited is busy, or that is over, and the agent has not heard so yet. It hears the nearest free times, and nobody is asked before that. It is looked at once more where the key and the amounts are taken (10), so that of two at the same moment one gets the hour | `odd_time` |
| 8. Approval | Money goes out that only a letter speaks of, which [says that we have promised it](said-to-be-promised.md), and the agent has not heard so yet. It can look whether it is so, and nobody is asked before that | `only_promised` |
| 8. Approval | The same was done at this record before, and [somebody has changed it since](changed-by-hand.md). An agent hears that first, and can leave it as it is. When it was [another agent of yours](changed-by-hand.md#two-agents-that-do-not-agree), it hears which one, and a person is asked when it goes to and fro | `changed_since` |
| 8. Approval | Something in the text of an agent [is for colleagues](for-colleagues.md), such as the price that the company pays itself, and somebody outside gets it. It has not heard so yet, and can write it without that | `for_colleagues` |
| 8. Approval | The text has signs such as `**` that [stay as they are](as-it-arrives.md) where it goes, or goes out as more text messages than it has to. An agent hears that first, and nobody is asked because of it |
| 8. Approval | The system [keeps only the beginning](kept-otherwise.md#the-next-time-it-is-known-before) of such a long text, as it has shown before. An agent hears that first, and can write it shorter. When it asks for the same once more, it is sent | `would_be_cut` |
| 8. Approval | An amount in the text of an agent, or the money that it moves, [is another one than it says](right-amounts.md): without the tax, in cents or in another currency where it was read. It has not heard so yet, and can write the right one | `wrong_amount` |
| 8. Hour | It would make a telephone ring at an hour at which [the area lets nothing go out](night-rest.md). A run waits until then and asks again. Only where it cannot wait so long is it refused, with the time | `not_at_this_hour` |
| 8. Approval | A text of an agent [tells somebody that we have promised them something](said-to-be-promised.md#when-the-agent-itself-writes-that-it-was-promised), and only they say so. The agent can write it without that, and nobody is asked before it has heard so | `confirms_promise` |
| 8. Approval | A text of an agent [gives somebody something](what-an-agent-gives-away.md): a discount, a voucher, a repair for nothing, a fee that is waived. No rule, no record and no colleague allows it. The agent can write it without that, and nobody is asked before it has heard so | `nobody_allowed` |
| 8. Approval | A text of an agent speaks of a photo, a receipt or another file as if it were here, and [it did not come with the letter that says so](not-attached.md). The agent can ask for it, and nobody is asked before it has heard so | `not_attached` |
| 8. Approval | Whoever it reaches has written that they want [to be reached in another way](how-to-reach.md): no call, no text message, no email, not at this address, not at this hour, or [from a person and no program](for-a-person.md). The agent can take another way, and nobody is asked before it has heard so | `asked_otherwise` |
| 8. Approval | Whoever it reaches has written, [nobody has answered yet](letters-that-wait.md), and this wants something from them: money, a paper by a day, a purchase, a review. The agent can leave it until their letter is answered, and nobody is asked before it has heard so | `letter_waits` |
| 8. Approval | Somebody [writes for a customer](for-somebody-else.md), and this tells them something out of the records of the customer, or changes something for the customer. Nothing that was read says that they may. The agent can ask for a power of attorney, and nobody is asked before it has heard so | `speaks_for` |
| 8. Approval | It follows from something [of which only somebody outside says that it is so](their-word.md): they have paid, have sent something back, never got it, or have cancelled before. Or its text says that it is so. No system that was read says so too, and no colleague. The agent can look there, and nobody is asked before it has heard so | `only_claimed` |
| 8. Approval | Its text says how something stands, and [the record that was read says otherwise](how-it-stands.md): the order is packed, and the text says that it is on its way. The agent can write it as it is, or read the record once more, and nobody is asked before it has heard so | `stands_otherwise` |
| 9. Data | [What the decision rests on](observations.md) is read again and has changed, or cannot be read any more. Of documents, the version and the [approval](knowledge.md#before-something-is-done) are asked for | `data_changed` |
| 9. Data | Somebody of the company [has answered the customer already](observations.md#when-somebody-else-has-answered-the-customer), and whoever decides here has not read it. Where nobody can read it again, a person decides: the result is `waiting` | `data_changed` |
| 9. Data | The read, or the connection it goes through, is stopped, so nobody can look | `stopped` |
| 10. Limit | The amount is not left. The key and the amounts are taken in one transaction | `over_limit` |
| 11. Do it | The business system refuses. Between 10 and 11 the stops are asked once more | the system's code |
| 12. Look | The `check` of the action does not show it | |

Before all of this, the step of an agent can refuse its own action with `not_true`: a text in it says that something was done, and [nothing shows it](sources-of-answers.md#in-the-text-of-an-action). With `not_finished` it refuses a text that [nobody has finished](unfinished-letters.md), such as "Dear [Customer Name]", or in which a sum or a day of the week is wrong. And with `not_complete` a text for whoever asked that [leaves out something that they asked for](sources-of-answers.md#what-was-asked). The gateway is not asked then.

Four refusals are only a word to the agent: `address_not_read`, when [it has read an address of the input nowhere](who-gets-it.md), `odd_phone`, when [a telephone number is not as it has read it](telephone-numbers.md), `strangers`, when people who do not know each other would read each other's addresses, and `other_language`, when [whoever gets the text writes in another language](their-language.md). Nothing happened, and nothing counts against a limit. When the agent sends exactly the same once more, a person is asked. When several of them are true at once, also with `nobody_reads`, `one_of_several`, `of_somebody_else`, `only_promised`, `came_earlier`, `odd_time`, `asked_otherwise`, `only_claimed`, `stands_otherwise` or `mixed_papers`, the agent hears [all of it in one answer](several-reasons.md).

With `mixed_papers` the gateway itself refuses an action of an agent, when its values are out of [several documents of one scan](files.md#several-documents-in-one-scan), so that the agent can take them from one. What it asks for again all the same goes to a person at check 8.

When an agent works as the [helper](teams.md) of another one, the checks 1, 3, 4 and 6 are asked about both, and one no is enough. A limit for each agent counts for both.

A read goes through 1 to 6, without the writer. What it saw is kept as an [observation](observations.md), and its number is the receipt. When it cannot be kept, nobody gets it.

When a check could not be made, the code is `unavailable`. An agent reads one sentence that helps it to go on, never the text of a policy. Where the business system refuses, or a person has said no, the sentence holds their words: these are marked as data (`said` of the result), as an answer is. The full reason is in the run record, in `action.refused`.

When it could not be made because the object store, the database or a key service is away, or because the settings of the area do not have the connection or have it as another kind, the run waits: the step of a workflow and the call of an agent are tried again after longer and longer pauses, up to half a minute, until it is back or the time of the run is over. When an agent has waited for more than an hour, a pause is a twentieth of the time so far, up to half an hour. That uses up no attempt of the step, no person is asked for an approval in the meantime, and no agent hears of it. In a [test](tests.md) a missing connection is a failure at once (`no_connection`), because somebody waits for the result. For another reason, such as a mistake in the Runtime, a step fails after five more tries, and an agent reads that the check could not be made.

## What comes back

| Result | Means | What to do |
| --- | --- | --- |
| `done` | It happened, and the look showed it. `receipt` is the number of the attempt. `notes` says what the reader has to know about the answer ([below](#notes)) | |
| `refused` | Nothing happened | An agent can try something else |
| `waiting` | A person has to say yes | Ask again with the `approvalId` after the signal |
| `needs_access` | The person for whom it happens has to [connect their account](person-access.md) first, or an operator has to say after [a restore](restore.md) whether it was done already. With `isAsked`, the system has asked [something back](mcp.md#a-server-that-asks-back) and has done nothing yet. They are asked with the question `questionId`. Nothing happened, and nothing counts against a limit | Ask again with the same request after the signal of the question |
| `needs_worker` | The system is an [action worker](workers.md), and none is there that can take the call now. With `broken`, the system refuses the sign-in of this connection, and the run [waits until it is repaired](connections.md#runs-wait-until-it-is-repaired). Nothing left, and nothing counts against a limit. Or the call had left before, and nobody can look now what became of it | Ask again with the same request after the signal `workerSignal(waitId)` |
| `failed` | Proven: nothing happened. Also when the system takes [no more calls for now](#when-a-system-takes-no-more-calls) | It can be asked again |
| `unknown` | Nobody can say whether it happened | A person looks. It is never sent again by itself |

A yes of the business system is not enough: when the look does not show it, the result is `unknown` with the problem `not_shown`. When the look itself fails, it is `unknown` as well, never `failed`. Two looks are no answer yet: one that the system turned away because it takes no more calls for now, and one of a [ready connection](ready-connections.md) that says that nobody can tell yet. After the first one the run waits and looks again. After the second one the `check` of the package can prove that it has happened, and never that it has not.

A few actions leave nothing that anybody could look at, such as the message of a Telegram bot, which cannot read what it has sent, or a link of Calendly. There the yes of the system is the whole proof. The `check` of the package is not asked, also not after a [restore](restore.md), and after a lost answer the result is `unknown` until a person says what is there. The [ready connection](ready-connections.md) says it for its action (`unseen`).

A request that is sent again after a restart, with the same `requestKey`, gets what became of it, also when a stop or another policy came since. It is never told that something was refused which was done.

### Notes

A connector can say something about its answer: a limit cut it, the account may not read a field, a rule of the system changed a value that was written. These words are in `notes` of the result and in the event `action.done`. An agent reads them behind the answer, under "About this answer". The sentences are ours, and a name in them is not: a sheet, a label or a folder is called what somebody has written. So all of them are marked as data, apart from the answer itself, and the agent is told to take them into account. At most 50 are kept, each with at most 1,000 characters.

The steps of a workflow do not read notes. A read whose list is only right as a whole says `needs_all: true`: when a limit would cut it, the read is refused with the code `not_all`, and the part is neither given nor kept.

The notes of an action are kept with its attempt, so whoever asks for the same work later gets them too, also after a restart. When the answer to the call was lost, the notes of the look stand in their place.

## The same work is done once

The package names the fields that say which work it is (`key`). Two requests with the same key are the same work, whichever run, agent or process asks. Ten at the same moment make one call; the others wait for its result. `5` and `5.00` are the same amount. A field of the key counts as it is read, not as it is typed: more spaces, signs that nobody sees and letters of full width make no other key. Capital letters and signs that only look alike do, because some systems tell them apart: when yours does not, let a read give the number that the key uses. A field can be a whole list or group too, such as the cells that an action changes (`${input.cells}`): the same values in the same order are the same work, a field that is null counts as one that is missing, and an empty list is no key. Beside the action stands what is in it, or a digest when that is long. The name of the action belongs to the key: an action that has another `id` in a new version is another action, and does the same work once more. The [comparison of the versions](changes.md#risk) says so. When the work failed, the key is free again. When a person has [taken it back](#asked-again-after-it-was-taken-back), it is not done any more, and a person says whether it is done once more.

What happens with a call that got no answer depends on the business system:

| | The system takes our key (`key_sent_as`) | It does not |
| --- | --- | --- |
| No answer | Sent again with the same key: 3 times at most, within 12 hours. One that never reached the system says nothing about those before it, and the next one goes all the same | Never sent again |
| Then | The look decides | The look decides: at once, then after 1, 2, 4, 8 … seconds, and a last time when late answers are over (`check.late`, 5 minutes when the action says nothing) |
| Still not clear | `unknown` | `unknown` |

[What the company has below each email](below-emails.md) is asked before the approval and lies beside the attempt, so a call that goes once more has the same words. An action of a ready connection can take several requests. It is still one attempt: what the connection has to know for the next try, such as the number of a draft, lies beside the attempt (`writeDown` of the ledger, [a function](ready-connections.md#a-function-in-code)), so a restart in between changes nothing. Some systems show only after a moment whether the call before has arrived. Such a connection says when it can know (`clearInMs`), and the next call waits for that, 5 minutes at most: a mail whose request got lost goes out about a minute later, and not twice.

A function of an [action worker](workers.md#use-it-in-a-package) always gets the key. An attempt is one call of it, so asking again gives what became of that call, and the function does not run a second time. When no worker had begun with it, nothing has happened, whatever became of the first try to ask: the run waits for a worker and gets a new attempt. After [a restore](restore.md) the Runtime does not know its calls any more: then it only looks what became of the attempt.

While a [stop](stops.md) covers an action, or when its run is over, nothing is sent again. The look alone finds out what the first call did. When it shows that nothing happened, the attempt is `failed` with the code `stopped` (or `canceled`), and a paused run does the action when the stop is over.

The states of an attempt, and no other way between them (a trigger in the database holds this too):

| From | To | When |
| --- | --- | --- |
| | `claimed` | The key is free and the amounts are left |
| `claimed` | `sent` | Just before the call |
| `claimed` | `failed` | A stop came between, or the process stopped: the call never left |
| `sent` | `done`, `failed` | It is proven |
| `sent` | `unknown` | Nobody can prove it |
| `unknown` | `done`, `failed` | A later look proves it, or a person says in the [inbox](console.md#a-result-that-nobody-knows) what they saw, and where |

An `unknown` attempt is looked at again after 15 minutes, 1, 4, 16 and 64 hours. What counts as `failed` because a look or a person did not see it is looked at again after 30 minutes and after 24 hours, because a system may do it late. A look that the system did not answer has shown nothing, so there it does not count: it is done again after half an hour, an hour, two, and then every 4 hours, until the system answers or 85 hours are over. When its key was used again meanwhile, the new attempt is looked at in its place, whatever its end was: the work of both can come. When a later look says something else than a person did, or shows what counted as failed, the state stays and the operators get an entry.

**One time for all Runtimes.** Whether an answer is late, and to which day a limit counts, follows the time that all Runtimes of a database share: [One time for all Runtimes](runtime.md#one-time-for-all-runtimes).

**The number of the attempt.** Some systems take no key, and still have a field into which something of ours can go. A connector for such a system writes the number of the attempt there ([ServiceNow](servicenow.md#a-new-record) does so). Then the look asks for this number first. When a record has it, the action happened, whatever the check of the package can see. When none has it, the check decides as always, because somebody may have emptied the field.

**A system that does it twice.** Some systems do one call two times, and the Runtime cannot prevent it when they do not take our key. It can notice it when the package says how the read shows it: `check: { read: refunds-of, expect: "len(${output.items}) > 0", times: "len(${output.items})" }`. Above 1, the action is `done`, the limit counts every time, and the operators get an entry. Without `times` nobody hears of it. Write `expect` so that it is still true for two: with `== 1` a second booking looks as if nothing had happened.

### When a system takes no more calls

When many cases run at once, a business system says "too many calls" (HTTP 429), and often how long to wait. That is no refusal. It has looked at nothing, so nothing happened, and nothing is known about a record:

- **An action whose system takes our key** goes once more with the same key, after the pause that the system asks for: three times at most, for no pause above 5 seconds, and only while the call has time for an answer ([HTTP](http.md#what-is-known-after-a-call), [MCP](mcp.md#what-a-tool-answers)). To a system without a key nothing is sent again by itself.
- **Then the case waits.** The step does its read or its action again after 10, 20, 40 and 60 seconds, and after that every 60 seconds, for up to an hour. Each pause is up to half shorter, by chance, so that cases that were sent away together do not come back together. None of this counts as an attempt of `retry`, so a system that takes 100 calls in a minute gets 1,000 cases done in a while, and nobody has to look at them. The page of the run says what the step waits for and until when. The record says "too many calls" once for an action, however often it was sent away.
- **The case stays in hand while it waits.** A person can cancel it, its `deadline` and the one of the step hold, it goes on after a restart, and a yes that a person gave still counts. Each attempt looks at the limits and the data anew.
- **After an hour it is `failed`** with the code `too_many_calls`. Then `retry` and `on_failure` of the step decide.
- **When the calls of a whole day are used up**, as Salesforce and HubSpot count them, the code is `day_used_up`. The [description of a ready connection](ready-connections.md#when-a-system-refuses) says how to know it. Nothing else is sent to this system for a while, the cases ask again after 7 to 15 minutes, and they do this for up to 26 hours. The operators have one entry for the connection, `connection.day_used_up`, however many cases wait. It goes by itself with the first call that works again. Some systems count one kind of call for itself, as YouTube does with searches. The description names it (`own_day` below `pace`, with the names of `addresses`): then only calls of this kind rest, everything else goes on, and the operators get no entry, because the connection works.
- **The calls of a day are there for the whole company.** A connection can say [how many of them are for the Runtime](connections.md#the-calls-of-a-day), and then the cases wait in the same way before the system says no, and before the shop gets nothing.
- **An agent** waits in the same way and as long. Without what it wanted to read it would decide with less, so the model hears of it only after the hour. In a [conversation](conversations.md) a person sits before the answer: of a read the agent hears after a minute, and at once when the calls of the day are used up. It says so, and the person can ask again.
- **The second look** at the data behind an action was not possible. So nobody hears that a record is gone. Nothing is done, and the run waits until the look is possible.

### When somebody has it open

A colleague has the price list open in Excel, a file is checked out, an order is open on a screen of SAP, or the nightly import holds the customer. The system then lets nobody else change it (HTTP 423, or words of its own), and nothing was changed. The code is `in_use`:

- **The case waits until they are done.** The step asks again after 10, 20, 40 and 60 seconds, then every minute, and after an hour every 2.5 to 5 minutes, for up to 24 hours. That is no attempt of `retry`, and nothing is written twice. Only this step waits: the connection goes on with everything else.
- **The page of the run says so**: "Waits since 10:32, because somebody else has open what it wants to change. It is tried again on …". The entry in its story has the words of the system, and there stands who has it open, when the system says it.
- **After a day it is `failed`** with the code `in_use`. Who has a file checked out for weeks does not give it back by waiting, so let a person know: `on_failure` with a step `ask`, or a message. A `deadline` of the workflow makes the wait shorter.
- **An agent** in a workflow waits in the same way, and the page of its run says so too. In a [conversation](conversations.md) it hears of it after a minute, also of an action, and says who has it open: often it is the person who asks. It does not look for another way, such as a copy beside the file.
- **Whoever presses a button**, such as **Try it** on the page of a connection, gets the reason at once and can press it again.

Each [ready connection](ready-connections.md#when-a-system-refuses) knows what its system says: Box, Dropbox, DocuSign, LinkedIn, Microsoft 365 with OneDrive, SharePoint, OneNote and Excel, Notion, Salesforce, SAP S/4HANA and Stripe. Every other system reached over [HTTP](http.md#what-is-known-after-a-call) is understood when it answers 423, and a [worker](workers.md#when-it-does-not-work) says it with the code `in_use`.

Some things look like this and are not. A record of Salesforce that is locked while its approval runs opens only when somebody decides, and a file under a rule for keeping stays as it is. There the step fails at once with the words of the system.

### When a system is away

A system that is started again, or whose proxy answers 502, 503 or 504 in its place, is away for some minutes. Every case that needs it in these minutes fails unless its package waits:

- **A step `read` or `action`** has `retry: { attempts: 6, wait: 10s, errors: any_error }`, for an action `errors: before_effect`. The pause doubles each time, so that is five minutes. The templates and the example `refund` do so. An action is tried again only when it is proven that nothing has happened, and never after a no of the system.
- **An agent** asks again for five minutes by itself, with the same pauses as above, when nobody answered its read (`not_reachable`, `connection_lost`, `no_answer`, `system_away`), its action never left, or the second look at the data behind it had no answer (`unavailable`). Then the model hears of it, and in a conversation of a read after a minute. An error that the system itself answered (500) it hears at once, because the same question often has the same answer. So it does when a check failed for any other reason (`unavailable` too).
- **For longer**, such as maintenance at night, a package writes more: `attempts: 10, wait: 1m` is four hours, and no pause is above one hour. An operator who knows of it before [plans a pause of the connection](stops.md#a-pause-that-is-planned), once or for each week. Then each step waits until this time is over, and so does an agent in a run. No attempt is used, and nobody is called because of it.
- **What a package says then** has to be true: nobody could read the invoice. That there is none, nobody knows.

### When our own database is away

The database of the Runtime can be away while a call is out: it starts again, changes over to its other machine, or takes no connection for a while. That says nothing about the business system, so it never decides what became of the call:

- The Runtime keeps the answer and writes it down when the database is back. It tries for 10 minutes. After that the result is `unknown` until the next look, which comes by itself.
- A look that the Runtime could not begin, because it could not read the settings of the connection, does not count as a look.
- A call of an [action worker](workers.md) goes through this database too. While it is away, the Runtime asks again as long as the call has time. The worker keeps its result and gives it when the Runtime answers.
- Before the call, a database or a key service that is away is no answer either. The code is `unavailable`, nothing was done, and the run waits until it is back. A secret that is not there, or that the area may not use, is a mistake: the action fails at once with `no_settings`.
- When the program is told to end while it waits, it ends. The next one finds out what became of the call.

## Limits

A limit counts a sum in one currency, or the number of actions, for each hour, day, week, month or case, and for each agent, person, workflow or the whole area. Windows are in the time zone of the area.

- The amount is taken before the call. Only a proven failure gives it back; an `unknown` attempt keeps it.
- Another currency than that of the limit is refused. Nothing is converted.
- An amount below zero is refused, so nobody makes room with it. This is found before a person is asked for an approval, and so is another currency.
- Each action has counters of its own. Two actions that call the same thing do not share one. What goes out [without a yes](approvals.md#a-large-amount-in-small-parts) can be added up over several actions, and then a person is asked.
- An action that is taken back does not give its amount back.
- `for: person` needs a person, and is refused without one.

## Approvals

[Approvals](approvals.md) are bound to one action with one input, one release, one case, the amount and what was seen. With another input the approval is refused, and the request without it asks for a new one. Two steps of a run that ask for exactly the same thing wait for one answer: a yes is for both, and it happens once. The amounts are taken first and the approval is used after it, so a limit that is used up does not use up a yes. A stop in the last moment does not use it up either: the approval is given back before the key is. Whoever said yes hears when nothing was done with it, and [why](approvals.md#emails).

When a ready connection can say [what would come of it](ready-connections.md#what-the-person-sees-before-the-yes), this is a part of what was seen. The system is asked before a person is, and once more after the yes. Another answer needs another yes.

Who started the run, and for whom it happens, cannot approve it, unless the action allows it with `own`. This holds in a [conversation](conversations.md#approvals-and-questions) too: whoever talks with the agent is the one for whom it happens. When a check of the content wants a person and the package names nobody, the operators are asked, for 24 hours and at most 48. The same holds for every change of a run in which something looked like an order hidden in a text.

## Hidden values

The input of a request, the ledger, the record and an approval hold signs such as `[iban 1 kfzqt]` in place of values that the area hides. The gateway puts the true values in for the checks and for the business system alone. A message about such a field does not quote it. Whether two requests are the same work is decided by the true values, of which the ledger keeps only digests. What a business system answers is checked before anybody sees it.

## Taking an action back

An operator, signed in as a person, takes back what an action did. The package names in `undo` which action does that. It is an action of its own, with its own policy, limits, approval and check, in the name of the person. The [Console](console.md#taking-an-action-back) has a page for it.

| Request | Does | Who |
| --- | --- | --- |
| `GET /api/v1/areas/<area>/actions/<receipt>` | Shows what was sent and answered, what would take it back and with which values, or why nothing can, and who has done so already. It asks no system | Operator, auditor |
| `POST …/actions/<receipt>/undo` | Takes it back. `outcome`: `done`, `done_before`, `waiting` (another person has to approve it), `unknown` (nobody knows whether it happened, and a [person has to look](console.md#a-result-that-nobody-knows)) or `refused` with the reason | Operator |

- The person needs the role `operator` in the area.
- Each field of its input gets the value of the field **with the same name** in what the action answered, or else in what it was asked. When a field is missing, it is refused (`cannot_undo`), and nothing is guessed.
- It works once. A second one gets `undone_before` with the number of the first. After a failure it can be tried again.
- Refused with `cannot_undo`: a `final` action, one that did not happen, one that is still `unknown` (say first what became of it), and an undo.
- It works after the run is over, and with a release that was taken back. A stop of the run, its workflow, its agent or its release does not hold it back; one of the area, the tool or the connection does.
- A [policy](policies.md) of the package has to allow it. Without one, nobody can take anything back.
- When it needs an approval, somebody else gives it, and the operator asks for the undo again. The yes alone does nothing. A no holds, however often somebody asks. When nobody answered in time, the operator can ask once more.

Both attempts know each other: the second one has the number of the first in `undoes`, and `ledger.undoOf` finds it from the first. Several steps are not taken back together. [What a run has left behind](stops.md#a-run-that-ends-in-the-middle) stands on its page, the last one first.

A workflow can do the same itself, for example in its `on_failure`: a step books, and another one cancels the booking. When the second action is the one that the first names in `undo`, and has the same key that an undo of a person would have, the ledger keeps which one it makes up for (`makes_up_for`), and the page says that the run took it back itself. It is for what people read: whether the work counts as done is decided as [below](#asked-again-after-it-was-taken-back).

### Asked again after it was taken back

A person has undone it on purpose, so it does not count as done, and no agent or workflow does it again by itself. Whoever asks for the same work then waits for the yes of a person, also when the package asks for none:

| Somebody asks for the same key | What they get |
| --- | --- |
| Nobody has taken it back | `done`, with the first receipt. With another input it is refused (`key_reused`) |
| It was taken back, with the same input or another one | `waiting`. After a yes it is done once more, and has a receipt of its own |
| Somebody is taking it back in this moment | The answer comes when that is over |
| Nobody knows whether it was taken back | Refused (`unavailable`): nothing is done, and nothing is told as done. Say first [what became of it](console.md#a-result-that-nobody-knows) |
| Taking it back has failed | `done`: it still stands |

- Those are asked whom the approval of the action names. When it names nobody, the owner of the action is asked, and the operators when no answer comes. The page of the approval says who took it back and when, and `takenBack` of the approval holds it.
- However many ask, and with however many yeses, it is done once. The business system gets another key than the first time: with the same one, it would answer with what is canceled.
- A yes is for this one time. When the second one is taken back too, the third needs a yes of its own.
- The amounts count in the limits each time.
- Only the undo of a person does this. When another action of the package cancels something, the Runtime does not know that it is about the same work, and the first one still counts as done.

### A number that reads like one that was done

The same invoice comes by email and once more on paper. On the one stands `RE-2027-0815`, and from the other an agent reads `RE 2027 0815`, `re-2027/0815` or, out of a scan, `RE-2O27-O8I5`. For the ledger these are keys of their own, and some systems do have two such numbers. So before money goes out, the ledger looks whether the same action was done for a key that reads alike, and a person says whether it is the same.

| Two keys read alike when they differ only in | Such as |
| --- | --- |
| Large and small letters | `RE-4711` and `re-4711` |
| The signs between the parts, or none | `RE-2027-0815`, `RE 2027/0815`, `RE20270815` |
| Zeros in front of a number that is the whole key | `004711` and `4711` |
| Signs that a scanner and a person mix up: O and 0, I, L and 1, Z and 2, S and 5, B and 8 | `O815` and `0815` |

Nobody is asked for this when the keys say something else: `4711-1-12` and `4711-11-2` are two lines of an order, `12.5` and `125` two amounts, and of an id that a program has made, such as `0015g00000abcDE`, each letter counts.

- **Only where money goes out:** the input holds an amount with a currency, or the action counts in a limit with one. For everything else it goes on as before. An undo is never asked about, because whoever takes something back has seen what it did.
- **Also with another amount,** in the same run or in one of last year. What failed does not count, and nor does what somebody or the run itself has [taken back](#taking-an-action-back). What is at work in this moment counts, and so does what [nobody knows](console.md#a-result-that-nobody-knows) yet: the question says so. Of ten that come at the same moment one goes out, and nine wait.
- **Who is asked.** The people who approve this action otherwise. Where the package names nobody, the owner of the action, and the operators when no answer comes. Where somebody [decides alone](approvals.md) about what they asked for, the stand-in decides about this. Such a request is never decided together with others (`approval.together`).
- **What they read:** the number that was used then, its amount and when, in the Console, in the conversation, in the chat program and in the email. In the Console "Open that run" leads there, for those who may see that run. Where the values of the case are hidden or deleted, its number is not shown.
- **A yes** says that it is another one. Is a third one done meanwhile, the people see that one too and are asked once more. After a yes, the business system gets this number as it was asked for.
- **A case can be the work.** Many packages have `${run.caseId}` in the key of the action, and the invoice in the key of the case. There another spelling makes another case, and it is seen all the same: the key of the case counts in the place of its id. Where the same number in two cases is other work for the package, nobody is asked about it.
- **How long it is known.** As long as the key, also after the values of the case are deleted: the ledger holds a digest that is made with [the encryption key](change-secrets.md#the-encryption-key) (`reads_as`). Only where the key names the case, nobody can tell after that whether it was the same number, and nobody is asked. What was done before the update to this version is known only by its exact key.

Two numbers that have nothing in common, such as your own number for an invoice and the one of the supplier, are not seen here. [What a package does about it](guide/engineer.md#the-same-invoice-under-another-number).

## Measured

On Linux (4 virtual processors of 2.1 GHz) with PostgreSQL 16 on the same machine:

| What | Result | Test |
| --- | --- | --- |
| Checks of one action, a look included, without the time of the business system | in the middle 8 to 16 ms, 95 of 100 under 12 to 21 ms | `gateway/__tests__/speed.integration.ts`, 1,000 calls |
| The same for an action that rests on a read, which is read a second time and compared | in the middle 12 to 21 ms, 95 of 100 under 15 to 24 ms | the same |
| Checks of one read, and keeping its answer in a folder | in the middle 6 to 11 ms, 95 of 100 under 8 to 15 ms | the same |
| 200 requests of 100 euros at once against a limit of 5,000, from four programs | exactly 50 taken, 100 times in a row, 150 ms for a round | `ledger/__tests__/load.integration.ts` with `LEDGER_ROUNDS=100` |

Every part in this test is the one of the program; only the business system is made up, and answers at once. An action writes five transactions, so a disk that is slow to confirm a write adds five times its delay. Each time stands with its range over six runs in one day, because a virtual machine is not always equally fast. Another machine with 4 processors needed 24.5 ms in the middle for an action. The target is 20 ms on a normal laptop. On a slower machine the test takes 60 times the smallest transaction of the store in its place.

### When things go wrong

`bun run load:faults` measures the promise "no silent duplicate". The real program works on a real database with a made-up company that counts every booking, and things go wrong on purpose: an answer is lost, comes late, is doubled, is slow, has the wrong shape or is an error. Programs are killed, the database restarts, and the systems of the company go away. At the end, three lists are compared: what the ledger says, what the systems did, and what the agents were told.

The large run of 26 December 2026 had 11,600 orders by 20 agents at once, with two programs on one database and a fault in 30 of 100 calls of a system. 57 times a program was killed, and 12 times PostgreSQL was restarted without a warning. It took 16 minutes on 4 processors ([the whole result](../../infra/load/agents/faults/results/2026-12-26-11600-seed-1.json)):

| What | Number |
| --- | --- |
| Actions that the agents tried and a system was called for | 11,117 |
| Duplicates, losses, wrong states and passed limits that nobody was told of | 0 |
| Done once, and everybody says so | 10,609 |
| Told loudly: a system without a key did it twice (269), or it happened after a look had found nothing (50) | 319 |
| Limits that such an entry passed, and it was told with it | 15 |
| Refused rightly, because of the limit | 392 |
| Not done although it was right | 207 (1.9 of 100): a fault hid the object (154), an answer was missing and a later look found that nothing had happened (31), the limit was full at that moment and had room in the end (22) |
| `unknown` at first | 43 (0.4 of 100): bad answers (28), no answer in time (8), too many calls (6), an error of the system (1) |
| `unknown` after the later looks of 24 hours | 0 |
| Not asked, because the work of the agent had been stopped before | 73 |

In [the same run a day earlier](../../infra/load/agents/faults/results/2026-12-25-11600-seed-1.json), 837 actions were not done although they were right: 439 because the system had said "too many calls", and 202 because it was away. Now the Runtime waits as long as the system asks, and sends such a call again.

A loud entry is an attempt marked for a person, with its own event in the record. For a system that takes no key and answers late, that is the best that can be had.

The same with one protection taken away shows that the run would find a mistake (600 orders each):

| Taken away | What the comparison finds |
| --- | --- |
| The key | 40 actions done again by the Runtime, 1 silent duplicate |
| The check of the result | 13 silent duplicates, 58 wrong states, 5 passed limits |
| The reservation of the limit | 12 passed limits |
| The [hiding of accounts](content-checks.md#on-a-bad-day) | The account of 586 of 600 orders in what the model was given, and in the database in the clear: in the input of 469 actions, in 120 rows of steps, in 15 of runs and in 515 of the engine |

A small run of 300 orders is part of the tests: `bun run test:platform infra/load/agents/faults`. How to run it by hand is in [infra/load](../../infra/load/README.md#the-agent-runtime-when-things-go-wrong).

With `--through door` the orders come from agents of another kit: programs outside the Runtime that call the same actions through the [open door](open-door.md#on-a-bad-day) and send a call again when no answer comes. That page has the numbers of such a run.

## For developers

`GatewayParts` (`gateway/parts.ts`) names what the gateway needs. The ledger has to be made with `onChange: attemptEvents(record, store)`: then the end of an attempt and its event in the record are one transaction.

```ts
const ledger = new PostgresLedger({ store, now: clock.now, onChange: attemptEvents(record, store) })
const gateway = new Gateway({ packages, facts: new StoredFacts(store), stops, policy, content, observations, approvals, ledger, record, connectors, clock, log }, { closing })
const result = await gateway.act(request, signal)
```

The tests of the gateway run twice: as the step of a workflow, and in `gateway/__tests__/in-a-conversation.integration.ts` once more as the answer to somebody who talks with the agent. A new test file in that folder is named in `talks-too.ts` beside it, and `talks-too.test.ts` says so without a database. What only a step of a workflow does takes its run from `newRun('sam', 'workflow')`.

- `gateway.undo({ areaId, attemptId, person })` takes an action back, and `gateway.lookAtUndo({ areaId, attemptId })` says what that would do.
- `closing` is aborted when the program ends. Calls that are out get their answer, and nothing new begins.
- `sweepArea(ledger, areaId, (attempt) => gateway.toolsOf(attempt), options)` goes on with calls whose process stopped.
- In the program they are `runtime.gateway` and `runtime.ledger`, made in `apps/agent-runtime/src/gateway-part.ts`. Its part `gateway` sweeps every area at the start and every minute. When the program ends, requests that are at work have until the deadline to end.
- The log has the kind of an error and where it came from, never its text, because that can quote a value.
- A connector gets the `call` of the action or read as `operation`, with `key_sent_as` beside it for an action.
- `gatewayTests` (`packages/agent-runtime/src/testing`) are the tests that every gateway has to pass, the double `MemoryGateway` too.
