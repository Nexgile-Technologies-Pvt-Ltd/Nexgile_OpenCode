# What stands on the page Problems, and when it goes

Operators read on the page [Problems](console.md#problems), below **What the Runtime has noticed**, what somebody has to look at or repair. Each entry has a code, which also stands in the answer of `GET /api/v1/areas/<area>/troubles` and in the [metrics](telemetry.md). There are two kinds:

- **Something is so now.** The entry goes away by itself when it is over, and nobody has to press anything. So whoever opens the page after half a year finds what is wrong today, and not what was wrong in between.
- **Something has happened.** The entry stays until an operator presses **I have seen it**, because nothing that the Runtime sees later makes it undone.

Of both kinds, **I have seen it** takes an entry out of the list. When it happens again, the entry is new again. An entry that somebody has seen is deleted after 90 days. What was wrong in the meantime stands in the [log of the program](log.md), and whoever wants to hear of something at once makes an [alert](alerts.md).

## What goes away by itself

"At once" means: when the Runtime sees it, which is the next call, the next message or the next minute.

| Code | It says | It goes when |
| --- | --- | --- |
| `a2a.agent_gone`, `alert.agent_gone`, `budget.agent_gone`, `channel.agent_gone`, `public.agent_gone`, `quality.agent_gone` | The settings name an agent that is not here any more | The settings name one that is here, or a release has the agent again ([releases](releases.md)) |
| `alert.subject_gone` | An alert is about a connection or a limit that is not here any more | It is here again, or the alert is about another one |
| `agent.silent` | An agent of another platform does not say how its work goes on | It answers, or asks something |
| `alert.not_sent` | An alert did not reach anybody by one of its ways | A message of it arrives by this way, or the way is taken out of the alert |
| `area.recovering` | Actions wait after a restore | An operator opens the area again ([restore](restore.md)) |
| `budget.near` | A budget is nearly used up | Its next time begins, more is allowed, or nothing is left of it |
| `budget.used_up` | A budget is used up | Its next time begins, or more is allowed ([budgets](budgets.md)) |
| `bases.nobody` | A knowledge base needs its owner, and nobody here is the owner | Somebody has the role, or nothing waits for the owner any more |
| `channel.login` | A chat program refuses the login of the bot | It takes the login |
| `check.away` | A check of your company does not answer | It answers. That a text was too long for it stays until somebody has seen it |
| `connection.account` | The account of a business system is missing, or may not do enough | It is there, or may do enough ([ready connections](ready-connections.md)) |
| `connection.changed`, `start.changed` | Another system answers in another way than before, or its events look different | What was missing comes again, or a version of the package has another `output` ([changed systems](changed-systems.md)) |
| `connection.day_used_up` | A business system takes no more calls today | A call works again, or after 26 hours |
| `connection.refused` | A business system refuses the sign-in of its connection | The sign-in works |
| `connection.share_nearly_used_up`, `connection.share_used_up` | The calls of a day for a business system are used up, or nearly | The next day, or when more is allowed |
| `channel.certificate_ends`, `connection.certificate_ends`, `connection.secret_ends`, `event_address.certificate_ends`, `model.certificate_ends`, `settings.ends_soon` | A certificate or a secret ends soon, or has ended | Within an hour after the new one is there ([change a key or a password](change-secrets.md#what-ends-by-itself)) |
| `danger.may_have_come` | [A letter may say that somebody was hurt or can be, or that data is in the wrong hands](danger-in-a-letter.md), and nobody looks after it yet | Somebody looks after each of them, or has said that it is done or none |
| `event_address.workflow_gone`, `schedule.workflow_gone` | The workflow is gone, so its address takes no events, or its schedule has stopped | A release has the workflow again |
| `facts.graph_away`, `index.own_away`, `search.model_away` | A store or a model beside the knowledge bases does not answer | It answers |
| `facts.graph_changed`, `facts.graph_left`, `index.own_left`, `search.left_out`, `search.no_index`, `search.no_model`, `search.no_pgvector` | Something about the search or the facts is not as it should be | The next round finds it in order ([search](search.md)) |
| `files.not_deleted` | Files whose time is over could not be deleted | They were, in one of the tries every hour |
| `files.office_away`, `files.scanner_away` | Old Office files cannot be opened, or nobody looks for viruses | The service answers |
| `files.space` | The files of an area take more than 80 % of their room | There is more room, or there are fewer files ([files](files.md)) |
| `identity.ends_soon` | The last day of an agent or a workflow comes | At once when somebody gives it a later day. When the day is over, the entry stays until then, because its runs wait ([identities](identities.md)) |
| `identity.shared_account` | Several agents use one account | Each has an account of its own |
| `identity.sponsor_gone` | The person who answers for an agent is gone | Somebody else is named, or they are back |
| `key.ends_soon` | An access key ends soon, or has ended | It is taken back, or 14 days after its end |
| `mail.not_reached` | Emails do not reach a person | One arrives, or the person has another address |
| `mail.not_sent` | Emails do not go out | One of those that the mail server refused goes out. When one was given up after 8 tries, the entry stays until the next start of the program, which sends it |
| `map.ends_soon` | The last day of entries of the business map comes | A new version names a later day, or the day is over |
| `map.no_look` | A source of the business map cannot be read | It can be read, or no entry rests on it any more |
| `map.nobody` | An entry of the business map has no owner here | Somebody has the role, or nothing waits for the owner any more |
| `map.stopped` | Entries of the business map are not used | The last one of this source is used again ([map watch](map-watch.md)) |
| `map.unclear` | Nobody can tell whether entries of the business map are right | The source says something about all of them |
| `memory.service_away`, `memory.service_changed`, `memory.service_keeps` | A memory service does not answer, was changed, or does not delete | It is in order ([own memory service](own-memory-service.md)) |
| `model.away`, `model.model_gone`, `model.not_allowed`, `model.not_set_up` | A model does not answer, does not exist, refuses the key, or is not set up | It answers, at most a minute later |
| `model.ends_soon` | A model ends soon, or has ended | No role has it any more |
| `model.no_price` | A model has no price | It has one, and answers |
| `model.other_version` | [Another model answers behind the same name](models.md#another-model-behind-the-same-name), and nobody here has changed anything | No role has this name any more, such as after the name that stays was taken. Before that, when somebody has seen it |
| `model.takes_turns` | Questions to a model wait for their turn | An answer comes while nobody waits, at most a minute later |
| `pages.nobody` | Approved documents have no owner here | Somebody has the role, or the documents are withdrawn |
| `quality.fell`, `quality.low` | The work of an agent became worse, or has a low score | The scores of the last days say something else ([scores](scores.md)) |
| `record.not_kept` | The record could not be signed or copied | It was, in one of the tries every five minutes |
| `release.key_ends_soon` | The time of a release key ends soon, or is over | One of the ways in [releases](releases.md#when-the-time-of-a-key-ends) is done |
| `release.lacks` | The settings do not have what a release needs | They have it, or no run needs the release any more |
| `release.revoked` | A release was revoked | Its key is trusted again |
| `release.tests` | The tests of an active release are not good | They ran again, the settings name the tested model again, or another release is active |
| `report.not_sent` | A report of the use did not reach everybody | The next one arrives |
| `request.may_have_come` | [Somebody may have asked about their own data](requests-of-people.md#what-stands-in-the-middle-of-a-letter), in the middle of a letter | Nothing of that kind waits for a person any more |
| `request.person_wanted` | [Somebody wants an answer from a person](for-a-person.md), and no person has answered yet | Somebody says of each of these letters that a person has answered, or that none is needed |
| `request.somebody_died` | [Somebody has died](somebody-has-died.md), as a letter says, and nobody has looked at it yet | Each of these letters was looked at: whoever has died is noted, or there is nothing to do |
| `rules.not_held`, `rules.not_taken` | The rules of the organization do not hold here, or their new version did not come in | They do |
| `schedule.no_connection` | The connection of a schedule is gone | It is here again |
| `secret.line_break` | A secret ends with a line break | Somebody has taken it out |
| `secret.new_refused` | A system does not take the new secret of its connection yet | It takes it |
| `secret.renew_soon` | A secret should be renewed | It is renewed ([secrets with a name](named-secrets.md)) |
| `secret.unreadable` | A secret cannot be read | It can be read |
| `start.not_asked`, `start.not_told` | The Runtime cannot ask a business system what is new, or the system does not tell it | It works |
| `studio.clock` | The clock of this server is wrong | It is right |
| `studio.refused` | Studio does not hear this Runtime any more | They are connected again |
| `telemetry.away` | Measurements do not arrive | The receiver takes them |
| `tools.changed` | A tool has changed | The owner has confirmed it, the server gives the approved one again, or no version in use has the entry any more |
| `tools.no_look` | The tools of a server cannot be looked at | They can, or nothing uses the server any more |
| `tries.asks`, `tries.over` | A failed run waits for a person, or is not tried again | It is tried again, or the run that came after it worked ([tries](tries.md)) |
| `webhook.off` | A program is not called any more | It is switched on again, or taken out |
| `worker.missing` | No worker takes a call | No run waits for it any more, at most ten minutes later |

## What stays until somebody has seen it

| Code | It says |
| --- | --- |
| `action.in_turns` | [Two agents or workflows do not agree](changed-by-hand.md#two-agents-that-do-not-agree): they set the same in turns, each of them to something else. It names both, and their last runs |
| `case.came_too_often` | More than 100 other things [came for one case](came-again.md), and what comes now is not kept |
| `channel.button_changed` | Somebody has changed a button in a chat program by hand |
| `channel.file_not_read`, `channel.thread_not_read` | A file, or the messages before a question, could not be read |
| `channel.not_answered`, `channel.not_sent` | A message got no answer, or did not arrive |
| `channel.refused`, `event.refused` | Messages or events without a right proof were refused |
| `content.harm`, `content.rule` | A text that can hurt people, or in which a rule has found something |
| `files.virus` | A virus was found in a file |
| `model.no_pictures` | A model did not take pictures, and got the text alone |
| `model.not_for_agent` | A model is not allowed for the work of an agent |
| `model.not_tested` | A model in a list could have stepped in, and has no good test |
| `outside.closed`, `outside.not_asked`, `outside.not_delivered` | Somebody outside could not answer |
| `record.wrong` | The record of a run was changed |
| `release.refused`, `release.taken_back` | A release was not installed, or was taken back in Studio |
| `schedule.same_case` | A schedule gave the same case twice |
| `start.in_circles` | A workflow starts again because of its own work, and its next run waits for an operator |
| `start.one_sender` | [One sender](starts.md#one-sender-with-very-many) has begun more runs in an hour than the package allows, and what came after that waits for you |
| `start.refused` | A run could not be started |

## For developers

An entry is a row of `troubles`: `addTrouble` writes one, or counts it once more. What is so for a while needs its end in the same change:

- `settleTroubles` for what is looked at again and again: give it all that holds now.
- `endTroubles`, `deleteTrouble` and `deleteTroubles` at the place that sees the good end, such as the first answer. After a start the program does not know what the one before it has told, so it also does it at the first good answer.

A new code needs its title in `apps/agent-console/src/agents/troubles.ts` and a row in one of the two tables above. `apps/agent-console/src/agents/__tests__/troubles.test.ts` compares them.
