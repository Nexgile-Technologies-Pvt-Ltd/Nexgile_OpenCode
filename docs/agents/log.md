# What the log says, and what to do

For whoever runs the Runtime. Every warning and every error that it writes stands here once: what happened, whether the Runtime repairs it by itself, and what you do. Look for the word of the field `event`, such as `part_is_down`.

## How a line looks

One JSON object a line, on the standard output:

```json
{"time":"2027-01-01T09:30:00.000Z","level":"warn","event":"part_is_down","part":"objects","error":"StoreError","code":"unreachable","objectStore":"ECONNREFUSED"}
```

| Field | Says |
| --- | --- |
| `level` | `info`: it was done, and nobody has to do anything. `warn`: something did not go as it should, and most of these the Runtime does again. `error`: something stands still or is broken |
| `event` | Which line it is. This page is sorted by what they are about |
| `area`, `run`, `connection`, `release`, … | What it is about, by its name or its id. With the id of a run you find it in the Console |
| `request` | The number of a request. An answer with an error has it too, as `requestId` and in the header `x-request-id` ([from a number to the line](#from-a-number-to-the-line)) |
| `theirs`, `trace` | The number that a program or a gateway in front of the Runtime gave the same request, and the number of its trace |
| `error`, `code` | The kind of an error and its code ([below](#what-code-says)). Some lines have both in `error` or `problem` |
| `objectStore` | It was the object store and not the database, and this is why |
| `at` | The place in our code. Send it along when you ask us for help |
| `why`, `says`, `hint` | A sentence of ours: what is wrong, or what to do |

**When you ask somebody for help,** give them [the report of `report`](report.md) together with the log: it says how your installation is, in numbers and without a name of yours.

**No line has the text of a request, an answer, a document or a foreign error in it**, because such a text can hold a secret or the data of a person. So you can give the log to somebody who helps you. It has names of areas, connections, agents and documents, ids, and the numbers of people and accounts.

**"Nothing" in the last column** means: the Runtime does it again by itself, usually within a minute, and nothing is lost in between. A single line of that kind needs no look. When it comes again and again for ten minutes, look at its `code`.

**Many different lines at once** have one reason: the database or the object store is away. Look for the first `part_is_down` or `engine_waits_for_the_database`, repair that, and the others end by themselves.

What is wrong in an area also stands on the page of its troubles in the Console, in words for its people ([runtime.md](runtime.md#what-an-operator-has-to-repair)). Your alerts can rest on both: [alerts.md](alerts.md), [telemetry.md](telemetry.md#charts-and-alerts).

### When the log itself cannot be written

No agent stands still for it. When the disk with the log is full, the Runtime says so once on the error output and goes on. What it would have written in the meantime is lost, and the record of the runs has everything all the same. As soon as there is room again, the log goes on by itself, and `log_lines_lost` says how many `lines` are missing `since` when.

When the program that takes the log has ended, as after `… run | logger`, the Runtime goes on too. But nobody can give it a new one: start it again when you need the log. So let the system take the log that also starts the program, such as systemd, Docker or Kubernetes.

### When the Runtime stood still

One thread of the Runtime does the work of everybody. When something holds that thread, everybody waits, and the lines beside it look like trouble with the database: `request_failed` with the code `busy`, all within the same few milliseconds. The line `stood_still` tells you that it was not the database.

```json
{"time":"2027-01-04T09:12:17.208Z","level":"warn","event":"stood_still","why":"own_work","ms":5400,"times":1,"allMs":5400,"processorMs":5310}
```

| `why` | It was | What to do |
| --- | --- | --- |
| `no_processor` | The machine was too full, or the container has reached the limit of its processors | Give it more ([how large](sizing.md)): `requests.cpu` in Kubernetes, and `limits.cpu` if you have set one, or `cpus` in Docker. A machine that was paused, as for a copy, has such a line once |
| `own_work` | Something very large went through an agent, such as a scan of hundreds of pages or an answer with tens of thousands of rows, or there is a mistake of ours | Once in a while: nothing, it went on by itself and nothing is lost. When it comes again: [run a second program](sizing.md) beside it, so that not everybody waits, and send us the line with the minute before it |

A program of `dev` or of a test does not write this line.

### From a number to the line

Somebody says that it did not work. Ask for the number: it is on each page and in each message where something went wrong here, and one tap selects all of it.

| Where it went wrong | The number is | Look for it in |
| --- | --- | --- |
| A page of the Console, or a program that asks the Runtime | That of the request, as in `requestId` | `request` |
| A page of the Console that broke in the browser | That of the line `page_broke` | `request` |
| An answer of an agent, in the Console or in a chat program | That of the run | `run`. The search of the page "Runs" takes it too |
| A message or a card in a chat program that was not taken | That of the event | `event` in the lines `channels.…` |
| The window for visitors | That of the request, or that of the conversation when an answer did not come | `request`, or the search of the page "Runs" |
| An email, or a page that says nothing | There is none | Ask for the time and the name of the person. Each request has a line `request` with `time` and `callerId` |

Look for the number as it is, without naming the field. Then you find all lines about it:

```sh
docker compose -f infra/agent-runtime/compose.yaml logs runtime --no-log-prefix --since 24h | grep 0199d2c4-86f2-72d7-a570-02086e4cc8fe
kubectl logs --selector app.kubernetes.io/component=runtime --since 24h --tail -1 | grep 0199d2c4-86f2-72d7-a570-02086e4cc8fe
```

**On the phone** the last twelve characters are enough, here `02086e4cc8fe`. The number also has the time in it: the first twelve digits, without the dash between them, are the milliseconds since 1970 as a hexadecimal number. So you know the day before you look:

```sh
date -d @$((0x0199d2c486f2 / 1000))   # 11 October 2025
```

**With several programs in a row** each has a number of its own, and the log puts them beside each other:

- A gateway, a proxy or your own program in front of the Runtime: when it sends `x-request-id`, `x-correlation-id`, `request-id`, `x-amzn-trace-id` or `traceparent`, its number stands in `theirs` or `trace` of each line about the request. Only numbers made of hexadecimal digits are taken, and never a name.
- A system or a model behind the Runtime: when it refuses something or breaks, the problem in the Console ends with "Number of this request over there". Give it to whoever runs that system. They find it in their log without knowing the Runtime.
- Studio: `studio_away` and `studio_refused` have the number under which Studio has the same request. A trial in the cloud has Studio's number in `theirs`.

### What `code` says

| `code` | Means | What to do |
| --- | --- | --- |
| `unreachable` | The database does not answer, or takes no changes. With `objectStore`: the object store | Look at it. [A Runtime that is silent](../runbooks/agent-runtime-silent.md) |
| `busy` | All connections to the database are in use, or the server has not enough memory, locks or connections now | With `stood_still` beside it, [it was not the database](#when-the-runtime-stood-still). Otherwise, when it goes on: more connections or a larger server ([sizing.md](sizing.md)) |
| `too_slow` | One question to the database took longer than its limit | When it goes on: look at the load of the database |
| `full` | The disk of the database, or with `objectStore` its disk, is full | Make room. Everything goes on by itself |
| `login_refused`, `certificate_refused` | The password or the certificate of the database has changed | Give the Runtime the new one and start it again ([change-secrets.md](change-secrets.md)) |
| `value_lost` | Bytes in the object store are gone or were changed | [What is missing, and how it comes back](restore.md#when-something-is-missing) |
| `away` with `SecretUnreadable` | The place where a secret lies does not answer | Look at that place: [secrets.md](secrets.md) |

## The start, the settings and the program itself

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `start_failed` | error | The program did not start, and ended. The line before it, or the text beside it, says which setting is wrong | Repair the setting. The command `check` says the same without a start ([runtime.md](runtime.md#settings)) |
| `part_failed_to_start` | error | One `part` did not start, so the program ends | Look at `code`. Start it again when the reason is gone |
| `part_failed_to_stop` | error | One `part` broke while the program was ending | Nothing. What it had in its hands goes on at the next start |
| `part_did_not_stop` | warn | One `part` was not done when the time of the stop was over | Nothing. Comes it at each stop, then give the program more time ([runtime.md](runtime.md#the-stop)) |
| `log_lines_lost` | warn | The log could not be written for some time: so many `lines` are missing, `since` when | See why its disk was full ([more](#when-the-log-itself-cannot-be-written)) |
| `part_is_down` | warn | `/health/ready` has found that a `part` (`database`, `objects` or `engine`) does not answer | Repair that part. The runs wait and go on by themselves |
| `part_is_full` | warn | The disk of the object store is full | Make room ([runtime.md](runtime.md#the-object-store)) |
| `part_not_followed` | warn | A change of a switch or a setting was not carried out everywhere yet: `what` | Nothing |
| `page_broke` | error | A page of the Console broke in somebody's browser, or with `stands` something in it did nothing: `page`, the kind of the `error`, and the place in our files (`at`, `build`) | The person loads the page again. Happens it again, then tell us, with the line |
| `stood_still` | warn | For `ms` milliseconds, two seconds or more, the Runtime did nothing for anybody: no page came, no call went out, and who waited read "too much to do now" (`busy`), although the database had nothing to do. `why` says what it was: `own_work` (one piece of work held everything up) or `no_processor` (the machine or the container gave it no time to work). One line a minute at most: `times` and `allMs` count those since the last line | [What to do](#when-the-runtime-stood-still) |
| `no_console` | warn | The pages of the Console are not in this program | Only when you build it yourself: build the Console first |
| `console_not_kept` | warn | The files of this version's Console could not be written into the object store. Until they are, pages of this version can wait for a file while an update [replaces one copy after the other](install.md#updates) | Nothing: it is tried again when somebody asks for one. Look at the object store when it stays so |
| `console_not_read` | warn | The files of another version's Console could not be read from the object store. `why` says so when somebody else has written them: they are not used | Nothing. With `why`, find out who writes into the object store |
| `names_not_possible_here` | error | Areas look for names in texts, and there is not enough memory for it. These areas take nothing in | Give the machine 200 MB more free memory ([personal-data.md](personal-data.md#when-they-cannot-run)) |
| `setting_hardly_meant` | warn | A `field` of the settings file can be read, and is hardly what you mean. `says` tells why | Look at the `line` of the file ([runtime.md](runtime.md#what-can-be-read-and-is-hardly-meant)) |
| `settings_file_changed` | warn | The settings file is another one than at the start. Nothing of the change holds yet | Start the program again, or put the file back |
| `settings_not_looked_at` | warn | The settings from the Console could not be read. Those of the last look hold | Nothing |
| `setting_not_ours` | warn | A setting in the database was not written by this Runtime, so it is not used | Find out who writes into the database: [area-settings.md](area-settings.md#change-agree-go-back) |
| `setting_not_usable` | warn | A setting from the Console does not fit this version. The one of the settings file holds | Set it again in the Console |
| `areas_closed` | warn | Areas have gone from the settings file. Their runs stand still, and their data stays | Write them back into the file if they went by mistake ([runtime.md](runtime.md#when-the-settings-change-while-cases-are-open)) |
| `organization_rules_not_ours` | warn | A rule of the organization in the database has a seal that does not fit, so it is not used | Somebody has written into the database, or a key is missing in the settings: `why` |
| `organization_rules_not_told` | warn | A change of these rules did not get to this area yet | Nothing |
| `store_call_inside_another` | warn | A mistake in our code: a call to the database inside another one | Nothing to repair for you. Tell us, with `outer` and `inner` |
| `recording_not_written` | warn | The recording of a run for tests could not be written. The run went on | Make room where the recordings lie, or look at the rights of the folder |

## The time

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `clock_differs_from_database` | warn | The clock of this machine and that of the database are `seconds` apart | Let a time service set both ([runtime.md](runtime.md#one-time-for-all-runtimes)) |
| `clock_is_right_again` | warn | They say the same again | Nothing |
| `clock_is_wrong` | error | One of the two has jumped by more than 15 minutes. The program goes on in the time that it had | Set it right before the next start |
| `clock_not_compared` | warn | The database did not say its time | Nothing |

## The database

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `database_does_not_answer` | warn | At the start the database does not answer. The program waits for it, a minute at most | Look at the address and at the database ([runtime.md](runtime.md#the-stop)) |
| `database_still_changing` | warn | Another program changes the tables for a new version. This one waits | Nothing. [install.md](install.md#when-something-does-not-work) when it does not end |
| `database_is_newer` | warn | A newer version has changed this database. This one goes on as well as it can | Bring this program up to date too ([database.md](database.md#versions)) |
| `database_letters` | warn | The database sorts or holds letters otherwise than it should | [database.md](database.md#the-letters-of-the-database) |
| `database_not_counted` | warn | After an update the database could not count its tables anew. Pages can be slow for some time | Run `ANALYZE` in the database, or wait: it does so by itself |
| `search_index_not_made` | warn | An index for the search could not be built: `why` | Nothing, unless `why` names a right or a missing extension ([search.md](search.md#when-something-is-wrong)) |
| `cleaning_failed` | error | What is too old was not deleted | Nothing |
| `part_not_cleaned` | warn | One `part` did not delete in an area what is too old. The other parts did | Nothing |
| `counting_failed` | error | The numbers of the area for your own dashboards were not counted | Nothing |

## The object store, backups and copies

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `object_store_is_full` | warn | At the start its disk is full. The program started, and everything can be read | Make room ([runtime.md](runtime.md#the-object-store)) |
| `object_store_is_another` | error | The object store is not the one of this database. Everything that needs it waits | Bring back the right one: often a disk that is not mounted ([restore.md](restore.md#the-object-store-is-another-one)) |
| `installation_not_compared` | warn | The database and the object store could not be compared, because one of them was away | Nothing |
| `changes_read_after_restore` | warn | After a restore: how many things that people had taken away since the copy the Runtime takes away again (`again`), how many an operator has to look at (`look`), and how many notes nobody can open (`unreadable`). Without these the line is info | [restore.md](restore.md#what-else-is-older-now) |
| `changes_not_read`, `changes_not_noted` | warn | What people changed could not be read after a restore, or not be written down beside the database. It is tried again every ten seconds | Look at the object store |
| `done_again_after_restore` | info | One of these things is taken away again: `type` as in the record of the area | |
| `not_done_again` | warn | It did not work this time, and is tried again after half a minute | The line says why |
| `database_came_back` | error | The database is an older one than before, such as after a restore. Actions wait in all areas | [restore.md](restore.md#bring-it-back) |
| `actions_wait_after_restore` | warn | At the start an area still waits after a restore | An operator looks at it and opens it in the Console ([restore.md](restore.md)) |
| `done_since_not_read` | warn | What was done after the backup could not be read for the page | Open the page again. Goes it on, then look at the place of the copies of the record |
| `operators_not_told` | warn | The operators could not be told of the restore yet | Nothing |
| `runtime_is_a_copy` | warn | This Runtime was set apart from another one, and writes only to people who have signed in here | Nothing, if that is what it is for ([copies.md](copies.md)) |
| `cost_beside_runs_not_counted` | warn | What a call to a model cost outside of a run is missing on the page **Cost** | Nothing. The line says how much it was ([usage.md](usage.md#beside-the-runs)) |
| `cost_by_account_not_counted` | warn | So many `calls` of models are missing on the page that stands [beside the bill of the maker](usage.md#beside-the-bill-of-the-maker) | Nothing. The cost of the runs and the limits have them |

## Secrets, keys and certificates

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `keys_lost` | warn | The settings say that these keys of the installation are lost. What they have encrypted cannot be read | Put them back if you find them ([change-secrets.md](change-secrets.md)) |
| `first_key_failed` | error | The new first key of `encryptionKeys` does not encrypt yet, because nobody could look whether all programs have it | Nothing ([change-secrets.md](change-secrets.md)) |
| `kept_key_unreadable` | warn | One value of a secret that the Console keeps cannot be read: `why` | Enter it again on the page **Secrets** ([named-secrets.md](named-secrets.md)) |
| `key_service_away` | warn | The place of the secrets does not answer. The values from before hold for `holds_for_s` seconds | Look at that place before this time is over ([secrets.md](secrets.md)) |
| `secret_place_not_tried` | warn | The test of a place for secrets ended for a reason that nobody foresaw | Press **Test** again. Tell us if it stays |
| `connection_secret_missing` | warn | A connection has no secret: `field` says which, `why` what is missing | Put the secret where the settings say. Actions over this connection are refused until then |
| `model_key_missing` | warn | The key of a model is missing | The same ([models.md](models.md#settings)) |
| `event_secret_missing`, `event_secret_short` | warn | The secret for the signature of events is missing or too short. Such events are refused | Give it 24 bytes or more, here and at whoever sends ([event-addresses.md](event-addresses.md)) |
| `hash_key_missing`, `hash_key_short` | warn | A key for hashes is missing or too short, so whatever uses it is refused | [reshape-data.md](reshape-data.md#for-who-runs-the-runtime) |
| `settings_end_soon` | warn | A secret or a certificate of the settings file ends soon, or has ended: `setting`, `until`. It is said once a day | Put the new one in its place ([change-secrets.md](change-secrets.md)) |
| `access_keys_not_looked_at`, `ends_of_secrets_not_looked_at` | warn | The hourly look at what ends soon did not work | Nothing. It comes again in an hour |
| `release_keys_not_looked_at` | warn | The look at keys that sign releases and end soon did not work | Nothing |

## The record

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `record_is_wrong` | error | The record of a run does not fit its seals: somebody has changed or deleted something | Keep the database as it is, and go by [record.md](record.md#who-can-change-it) |
| `record_is_newer` | warn | Newer entries of the record cannot be checked by this version | Nothing. The newer version checks and signs them |
| `record_not_kept` | error | The copies or the cleaning of the record did not go through | Nothing |
| `no_copies_of_the_record` | warn | The setting `record.copies` is missing, so nobody outside can see a change of the record | Name a place for the copies ([record.md](record.md)) |
| `refusal_not_written` | warn | An action was refused, and the record does not have it | Nothing. The refusal holds |

## Runs and the engine

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `run_has_no_program` | warn | A run needs another version of the program | Nothing during an update. Else [engine.md](engine.md#for-the-operator) |
| `run_has_no_release` | warn | The release of a run cannot be opened, so the run stands still: `why` | [engine.md](engine.md#for-the-operator) |
| `engine_waits_for_the_database` | warn | The engine waits for the database: `why` | Repair the database. The runs go on by themselves |
| `engine_waits_for_the_object_store` | warn | The engine waits for the object store: `objectStore` | Repair it. The runs go on by themselves |
| `run_goes_on_later` | warn | The database refused to write something of a run | Nothing. Comes it again and again, then look at the log of the database |
| `engine_says` | warn, error | The library under the engine wrote a line that cannot quote a value: `message` | Nothing. Comes it again and again, then tell us |
| `runs_wait_for_room` | warn | So many large runs wait for memory | Nothing. Comes it every day: [engine.md](engine.md#runs-that-hold-much) |
| `run_shown_without_engine` | warn | The page of a run stood there without what the engine knows | Nothing |
| `run_shown_without_names`, `list_shown_without_titles` | warn | A page shows ids in the place of names, because the release was not read in time | Nothing |
| `steps_run_again_broke_off` | error | Somebody let many runs go on at once, and it ended after `done` of them | Look at `code`, and press again for the rest |
| `answer_not_shown` | warn | What an agent writes could not be shown while it was written. The answer itself is whole | Nothing |
| `release_lacks` | warn | A release that is in use needs a connection, a model or a label that is not there | Give it, or activate another release ([runtime.md](runtime.md#when-the-settings-change-while-cases-are-open)) |
| `release_not_read` | warn | A release in use cannot be read by this version, so nothing starts with it | [install.md](install.md#updates) |
| `release_refused` | warn | A file in the folder of releases was not installed: `reason` | [releases.md](releases.md#when-a-release-is-refused) |
| `release_revoked` | warn | The key that has signed this release does not hold any more, so it is out of use | [releases.md](releases.md#when-a-release-is-refused) |
| `release_taken_back` | warn | Studio has taken this release back | Activate another one. Studio says why ([connect-studio.md](connect-studio.md)) |
| `release_keys_not_followed`, `release_needs_not_looked_at` | warn | A look at the releases in use did not work | Nothing |
| `releases_folder_not_read` | warn | The folder of releases cannot be read: `code` | Look at the folder and its rights |
| `package_rules_not_read`, `package_rules_not_looked_at` | warn | The rules of the active packages could not be read | Nothing |
| `stop_name_not_looked_at` | warn | The page for a stop shows an id in the place of a name | Nothing |
| `stops.round_failed`, `stops.area_failed`, `stops.pauses_failed` | warn | A round that carries out what was stopped, or that begins and ends [planned pauses](stops.md#a-pause-that-is-planned), did not work | Nothing. Nothing new begins in the meantime |
| `stops.run_not_ended`, `stops.run_not_told` | warn | A run could not be ended, or could not be told of a stop | Nothing. It is tried again after two seconds ([stops.md](stops.md)) |
| `stop_cases_go_on`, `stop_cases_by_hand` | info | Somebody has decided about [cases that wait at a stop](stops.md#cases-that-wait), or has done them by hand: `cases` says how many | Nothing |
| `case_looked_at` | info | Somebody has read [what came for a case](came-again.md) after its run had begun: `run`, `by`, and `up_to`, the number of the last thing | Nothing |
| `run_settled` | info | Somebody has said that [nothing is left to do](stops.md#nothing-is-left-to-do-here) in a run that ended in the middle | Nothing |
| `sender_goes_on`, `sender_canceled` | info | Somebody has decided about the many runs [of one sender](starts.md#one-sender-with-very-many): they go on, or all of them are canceled. `runs` says how many | Nothing |
| `run_not_settled` | warn | This could not be written down for a run: `error` is its kind | Say it again |
| `stops.case_not_moved` | warn | Something went wrong while a case went on as a new run: `error` is its kind | Nothing. It is tried again after some seconds, later every ten minutes, and the page of the stop says when |
| `run_question_failed` | warn | A question about runs was not answered because of a mistake | Ask again. Tell us if it stays |
| `run_questions_wait` | warn | Questions about runs could not go on | Nothing |
| `run_file_failed` | warn | A file with many runs was not made | Ask for it again. Tell us if it stays |
| `run_files_wait`, `run_files_not_cleaned` | warn | Such files could not be made, or old ones not be deleted | Nothing |
| `series.failed` | warn | A run of a series could not be begun or counted | Nothing |
| `try_systems_not_made` | warn | The made-up systems for a try were not made: `why` | Look at the address of the made-up systems in the settings |
| `try_systems_not_taken_away` | warn | Those of a try that is over are still there | Nothing |
| `tries_failed` | error | The look at tries that are over did not work | Nothing |

## Actions and the systems behind them

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `connector_failed` | warn | A call to a system ended with a mistake in our connector | The run shows it as an action without a clear end: [runbook](../runbooks/agent-action-unknown.md). Tell us |
| `action_answer_does_not_fit` | warn | The answer of a system is not as the tool describes it: `problem` says where. The action was done, and the agent gets no answer | Correct `output` of the tool in the package |
| `answered_not_known` | warn | Before an answer went out to a customer, the system could not say whether a colleague has answered already (`code`) | Nothing for one: the answer goes its way, and whoever has to say yes reads that it is not known. When it goes on, look at the connection |
| `hours_not_known` | warn | Before an [appointment](appointments.md) was made or moved, the system could not say who is busy then (`code`) | Nothing for one: the appointment is made as before. When it goes on, look at the connection, and whether its account may read the calendar |
| `action_answer_not_checked` | warn | The answer of a system came, and could not be looked at before the agent reads it | Look at `problem`. The action was done, the agent gets no answer, and nobody does it again |
| `place_not_read` | warn | Where the last action of a kind went could not be read, so whoever is asked about [another place](approvals.md#another-bank-account-than-before) does not see the one of before beside it. They are asked all the same | Look at `problem`. When it goes on, the database is the cause |
| `night_rest_not_asked_again` | warn | The rule [when nothing makes a telephone ring](night-rest.md) was changed, and the actions that wait for the morning could not be asked at once whether they may go out now | Nothing. They look at the clock again by themselves when their time has come. Whoever cannot wait uses “Send it now” on the page of the run |
| `action_result_not_written` | warn | An action was done, and its end could not be written down. It is looked up later | Nothing. When it stays open: [runbook](../runbooks/agent-action-unknown.md) |
| `action_not_looked_after`, `actions_not_looked_after` | warn | Nobody could look what became of an action without an answer | Nothing. When it goes on: [runbook](../runbooks/agent-action-unknown.md) |
| `an_action_ended_otherwise` | warn | The system says something else about so many actions than the record had | Look at them on the page **Actions** |
| `gateway_check_failed` | warn | A check before an action got no answer, so the action waits | [Runbook](../runbooks/agent-gateway-refuses-all.md) |
| `not_looked_before` | warn | An agent's action could not be looked at before its step ends, so the agent hears of one reason at a time. The action itself is looked at as always | Nothing. When it comes often, look at the database: `problem` ([several-reasons.md](several-reasons.md)) |
| `approval_condition_failed` | warn | The condition that says whether an approval is needed cannot be worked out. So an approval is needed | Correct `when` in the package |
| `approval_words_failed` | warn | The words of an approval cannot be filled in. The people of the area are asked in the usual words | Correct `asks` in the package: `at` says where |
| `approvers_not_told` | warn | People said yes, the action was not done, and they could not be told | Tell them, or show them the page of the approval |
| `yes_not_given_back` | warn | A yes was taken for an action that did not begin, and could not be given back | Ask for the approval again if the run does not |
| `place_of_file_not_written` | warn | A file was put into a system, and the record does not know where | Nothing. The file is there |
| `page_versions_not_noted` | warn | Which version of a page an agent has read was not noted | Nothing. The next read does it |
| `connection_use_not_noted` | warn | When a connection was last used was not noted | Nothing |
| `connection_calls_not_noted` | warn | Some calls of a connection were not added to the numbers of their day | Nothing. Its page shows fewer calls for that day |
| `system_changed` | warn | A field that always came stays empty, or no run gets an answer that fits. `what` says which of the two | Compare the system with the package ([changed-systems.md](changed-systems.md)) |
| `answers_not_counted` | warn | What the answers of the last half minute had in them was not written down | Nothing |
| `connection_refused` | warn | A system refuses the login of a connection. Runs that need it wait | Give it a new login ([change-secrets.md](change-secrets.md)) |
| `connection_not_looked_at`, `connection_repairs_failed`, `runs_not_told` | warn | A connection that was broken could not be looked at, or the runs that wait for it not be told | Nothing |
| `connection_is_not_as_set` | warn | A connection is another one than people have agreed to. It is not used | Somebody has to agree to the change ([runtime.md](runtime.md#when-the-settings-change-while-cases-are-open)) |
| `connections_removed` | warn | Connections have gone from the settings file | Write them back if they went by mistake |
| `connection_checks_not_looked`, `connection_proofs_not_looked` | warn | Nobody could look whether the test of a connection was asked for | Nothing |
| `connection_check_failed`, `connection_proof_failed` | warn | The test of a connection ended with a mistake of ours | Press **Test** again. Tell us if it stays |
| `connection_check_lost` | warn | The key that encrypted the state of a test is gone, so the test ended | Begin it again, and look in the system for what it has left |
| `account_not_connected` | warn | Somebody wanted to connect an account, and it did not work: `reason` | Look at the reason: often the address of the Runtime is missing at the service ([sign-ins.md](sign-ins.md)) |
| `account_not_looked_at` | warn | The account is connected, and its first test did not work | Nothing. The next look comes within the hour |
| `app_starts.account_not_looked_at` | warn | The account of a start that asks a system could not be tested | Nothing |
| `ready_connections_not_looked_at`, `person_access_not_looked_at`, `identities_not_looked_at` | warn | A look at accounts, at the access of people or at who answers for an agent did not work | Nothing. It comes again in an hour |
| `day_limit_not_told` | warn | A system said that its limit for the day is reached, and that was not written down | Nothing. Its next answer says it again |
| `mcp_secret_not_kept` | warn | The secret of an MCP server that somebody connected could not be kept | Connect it again ([mcp.md](mcp.md)) |
| `tools_changed`, `tool_changed` | warn | An MCP server or another agent describes a tool otherwise than before. The tool is not used any more | Look at it, and agree to it in the Console ([mcp.md](mcp.md#what-a-tool-answers)) |
| `tools_not_looked_at` | warn | The hourly look at these tools did not work | Nothing. It comes again in an hour |
| `worker_call_unreadable` | warn | A call for a worker of yours is encrypted with a key that this program does not have | Give this program the same keys as the others ([change-secrets.md](change-secrets.md)) |
| `workers.round_failed`, `workers.signal_failed` | warn | The work for your own workers did not go on | Nothing |
| `other_agents.round_failed`, `other_agents.look_failed` | warn | What an agent of somebody else does could not be asked | Nothing ([other-agents.md](other-agents.md)) |
| `company_check_away` | warn | The server of a check of your own does not answer: `why` | Look at it. What goes on meanwhile says [company-checks.md](company-checks.md#while-the-server-is-away) |

## Models and budgets

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `model_not_tested`, `models_not_tested` | warn | The test of a model could not be done | Press **Test** again. The daily one comes by itself |
| `model_states_failed` | warn | Which models are away could not be read or written. This program remembers for itself | Nothing |
| `model_other_version` | info | Another model answers [behind the same name](models.md#another-model-behind-the-same-name): `connection`, `model`, `version`, `before` | Run the tests of its releases again, on the page Models |
| `model_versions_failed` | warn | Which version of a model has answered could not be written down | Nothing. The next answer writes it |
| `model_ends_not_looked_at`, `names_not_looked_at` | warn | The look at models that their vendor ends, or at names that nobody has any more, did not work | Nothing. It comes again in an hour |
| `budgets_models_failed` | error | After a change of the models, the prices for the budgets were not worked out. Those of before hold | Change the setting again, or start the program again |
| `budgets_not_looked_at`, `budget_wait_not_told`, `budgets.call_not_ended` | warn | The budgets were not counted, or a run that waits for room was not told | Nothing |
| `name_finder_away`, `name_finder_ended`, `name_finder_hangs` | warn | The program that finds names in texts has ended or does not answer. Texts wait and do not leave without it | Nothing. When it goes on, give the machine more memory ([personal-data.md](personal-data.md#when-they-cannot-run)) |
| `name_finder_too_large` | warn | It needed too much memory and was started again | Nothing. Comes it every hour, then tell us |

## People, signing in, approvals and emails

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `sign_in_failed` | warn | Somebody could not sign in. `kind` and `reason` say why: `down` is the service, `wrong` its settings | [runtime.md](runtime.md#signing-in), [change-secrets.md](change-secrets.md#the-secret-of-the-sign-in-service) |
| `sign_in_service_down` | warn | The sign-in service does not say whether somebody may still work here | Look at the service. They go on with the roles of before until their session ends |
| `sign_in_check_failed` | error | The look at who may still work here did not work | Nothing |
| `address_of_who_left` | warn | Somebody signed in with the address of a person who has left, and did not get the role that the settings give to this address. `before`: who had it | Take the address out of the settings, or give the role by hand ([runtime.md](runtime.md#when-somebody-leaves)) |
| `person_moved` | info | Somebody came for the first time through the sign-in service of today, and is the person whom the service of before knew. `by`: `directory`, `number` or `address` | Nothing ([change-sign-in.md](change-sign-in.md)) |
| `person_not_moved` | warn | Somebody has the address of a person of the service before, and is a new person all the same. `reason`: `left`, `long_ago` or `several`. `people`: who has the address | Give them their roles by hand when they are the same one ([change-sign-in.md](change-sign-in.md#who-is-not-found-again)) |
| `sessions_of_before_ended` | info | The settings name another sign-in service than before. So many sessions have ended, and these people sign in once more | Nothing |
| `people_of_another_sign_in_service` | warn | As at the start of a program of your own ("is another sign-in service than the one …"), on a machine that gives the Runtime its settings by itself | [change-sign-in.md](change-sign-in.md) |
| `groups_left_out` | warn | The service has left out the groups of a person because there are too many | [runtime.md](runtime.md#signing-in) |
| `no_emails` | warn | The setting `mail` is missing, so nobody gets an email | Name your mail server ([runtime.md](runtime.md#settings)) |
| `mail_server_does_not_take_emails` | warn | The mail server does not answer or refuses the login. `why`: what to repair, where the Runtime knows it | Go by the `code` ([approvals.md](approvals.md#when-an-email-does-not-go-out)) |
| `people.mail_failed`, `people.outside_mail_failed` | warn | An email did not go out. `ends`: nobody tries it again | The same |
| `people.outside_code_failed`, `public_code_failed` | warn | The email with a code for somebody outside did not go out | The person asks for another one. Look at the mail server |
| `people.no_address` | warn | A person has no email address, so nobody can write to them. The page Problems names them (`mail.not_reached`) | Enter it in your sign-in service |
| `people.mails_failed`, `people.round_failed`, `people.area_failed`, `people.step_failed` | warn | The round over approvals, questions, reminders and emails did not work | Nothing |
| `people.not_in_time` | warn | A yes or a no that waited in case [somebody takes it back](approvals.md#i-have-pressed-the-wrong-one) could not be counted to the second | Nothing. The next round counts it |
| `people.roles_failed` | warn | A role that somebody had for a time, and that has ended, could not be taken out of the list yet | Nothing. The next round does it |
| `people.signal_failed` | warn | An answer of a person is written down, and the run could not be told yet | Nothing. It is told when the database is back |
| `mail_design_not_used` | warn | The design for emails of your organization cannot be used: `why`. Emails go out in the plain one | [mail-designs.md](mail-designs.md) |
| `person_requests_failed`, `person_request_failed`, `person_request_place_failed`, `person_request_find_failed` | warn | The search for the data of a person, or their deletion, did not go on at one place | Nothing. The page of the request says what is still open ([requests-of-people.md](requests-of-people.md)) |
| `translation_not_recorded` | warn | Somebody asked for the texts of an approval or a question in their language, and the record could not note what they were shown. So they see no translation | Nothing. They press again. If it happens often, look at the [database](#the-database) |

## Chat programs and conversations

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `channels.not_sent`, `channels.event_failed`, `channels.card_failed` | warn | A message, an event or a card did not go through. `ends: 1`: nobody tries it again | Go by the `code` ([channels.md](channels.md#when-something-fails)) |
| `channels.not_listening` | warn | The line to the chat program broke | Nothing. Goes it on, then look at the login of the bot |
| `channels.round_failed`, `channels.not_looked_at`, `channels.not_cleaned`, `channels.not_asking` | warn | The round over the chat programs did not work | Nothing |
| `channels.not_left` | warn | A chat program was taken out, and its line could not be closed | Nothing |
| `channels.roles_end_not_told` | warn | Somebody could not be told that their roles end | Nothing |
| `conversation_not_followed` | warn | The line over which conversations are followed broke | Nothing |
| `conversations_not_looked_at` | warn | The look at old conversations did not work | Nothing |

## What begins runs, and programs that ask

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `starts.schedule_late` | warn | A schedule comes more than a minute late. `starts` says whether it still begins | Nothing, when the program was off. Else look at the load |
| `starts.schedule_failed` | warn | A schedule could not be started | Nothing |
| `starts.run_not_given` | warn | The engine did not take a run | Nothing. The next round gives it again ([starts.md](starts.md#in-the-log)) |
| `starts.round_failed`, `starts.area_failed`, `app_starts.round_failed`, `app_starts.look_failed` | warn | A round over the starts did not work | Nothing. Nothing is lost in between |
| `starts_not_followed`, `schedules_not_looked_at` | warn | A change of schedules or starts is not taken over yet | Nothing |
| `event_file_not_fetched` | warn | An event names a file, and it could not be fetched: `code` | With `may_pass` nothing. Else look at the address and the login for files ([files.md](files.md)) |
| `webhooks.not_sent` | warn | A program of yours did not take a call. `ends: 1` was the last try | Look at that program ([programs.md](programs.md#in-the-log)) |
| `webhooks.not_done`, `run_news_failed` | warn | The round of these calls did not work | Nothing |
| `stream_not_read` | warn | Somebody follows runs and does not read: 1 MB lay there, and the line was ended | Look at that program |
| `stream_waits` | warn | The database is away. Whoever follows stays | Nothing |
| `stream_failed` | error | The line of somebody who follows was ended because of a mistake of ours | Tell us |
| `stream_sessions_not_asked` | warn | Whether the people who follow are still signed in could not be asked | Nothing |
| `request_failed` | error | A request was answered with 500 or 503: `route` and `code` | With a `code` from [above](#what-code-says) go by it. Else tell us, with `at` |
| `answer_broke_off` | error | An answer, such as a download, ended in its middle | Whoever wanted it tries again. Go by the `code` |
| `answer_not_described` | warn | A mistake of ours: an answer has a status, or is of a `type`, that the interface does not describe | Nothing to repair for you. Tell us |
| `answer_has_newer_words` | warn | An answer has words of a newer version in it | Nothing during an update ([install.md](install.md#updates)) |
| `unused_files_left` | warn | A request was refused, and the files that came with it are still there | Nothing. They go when their time is over |
| `grpc_failed` | error | A gRPC call was answered with a mistake | As `request_failed` |
| `grpc_not_stopped` | warn | Somebody has gone, and their call could not be stopped | Nothing |
| `grpc_certificate_ends` | warn | The certificate of the gRPC address ends soon: `until` | Put a new one there. It is read without a start ([grpc.md](grpc.md#turn-it-on)) |
| `grpc_certificate_wrong` | error | The new certificate cannot be used. The one of before goes on | `setting` and `message` say what is wrong |
| `ready_tool_error` | warn | The address for agents as tools got a request that it does not understand | Look at the program that asks ([ready-code.md](ready-code.md)) |
| `door_too_many_requests` | warn | A key of the open door asks more often than it may | Look at that agent ([open-door.md](open-door.md#too-many-requests)) |
| `door_error` | warn | The open door got a request that it does not understand, or a mistake of ours | Nothing. Comes it with each call, then tell us |
| `door_runs_not_ended` | warn | Runs of the door that nobody uses any more were not ended | Nothing |
| `guard_too_many_requests` | warn | A program asks the checks more often than it may | [checks-for-programs.md](checks-for-programs.md#for-the-person-who-runs-the-runtime) |
| `guard_policies_not_read`, `guard_not_cleaned` | warn | The rules of these checks were not read, or old ones not be deleted | Nothing |
| `refusal_not_counted` | warn, error | Somebody or a program was refused, and it was not counted for the page that shows it | Nothing |
| `task_line_ended` | warn | The line over which another agent follows its task ended | Nothing. It comes again ([asked-by-others.md](asked-by-others.md)) |
| `public_agents_not_looked_at`, `visitors_not_deleted` | warn | The look at agents for everybody did not work, or old visitors are still there | Nothing |
| `decision_without_package` | warn | The page of an answer for a program shows less, because its release was not read | Nothing |
| `start_list_waits` | warn | The next line of a [list of starts](start-lists.md) could not begin: `area`, `list`. It is tried again in a moment | Nothing. When it comes again and again, `code` says why |
| `start_lists_wait` | warn | The lists of an `area` could not be looked at | Nothing |
| `letters_came_back` | info | The Runtime has asked [whether mails arrived](came-back.md#when-the-runtime-looks): `asked` so many, `back` came back, `late` are still tried, and of `notAsked` nobody can say it | Nothing. The page **Mails that came back** has them |
| `letters_not_looked_for` | warn | That went wrong for an `area`, with a `code`. It is asked again in a quarter of an hour | Nothing. When it comes again and again, `code` says why |
| `start_list_unreadable` | warn | The lines of a list cannot be read, because the `encryptionKeys` of the settings have no key for them. The list waits | Put the key back into the settings ([change-secrets.md](change-secrets.md)). Without it, somebody stops the list and begins another one with the table |

## Files and documents

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `virus_scanner_away` | warn | The program that looks for viruses does not answer: `why` | Repair it. Files wait until then ([files.md](files.md#look-for-viruses)) |
| `file_look_failed` | error | The look at a new file ended with a mistake | Bring the file again. Tell us if it stays |
| `file_class_not_read` | warn | The label in a file could not be read, so it counts as a file that nobody can read, which has the highest class | Nothing. Somebody can set its class by hand ([classes-of-information.md](classes-of-information.md)) |
| `file_password_unreadable` | warn | A password with which files open could not be read: `secret` says which, `why` what is missing. Files that need it stay closed, and somebody is asked for it where the area says so | Put it right where the secret lies, on its page under **Secrets** ([locked-files.md](locked-files.md)) |
| `given_file_lost` | error | A file that somebody opened is gone from the object store | [restore.md](restore.md#when-something-is-missing) |
| `files_not_deleted_yet`, `files_cleaning_failed` | error | Old files are still there | Nothing |
| `office_away` | warn | The service that opens old Office files is away: `why` | Look at it. Whoever reads such a file waits |
| `office_look_failed` | error | Nobody could look whether it is there | Nothing |
| `pages_wait`, `pages_not_read_now`, `page_not_read_later` | warn | Pages of a scanned document were not read | Nothing |
| `reading_test_waits` | warn | A test of how well pages are read did not go on | Nothing |
| `documents_not_classed` | error | Documents got no class after the rules were changed | Nothing. Those without a class stay closed for agents until then |
| `document_records_failed` | warn | The values from documents were not compared | Nothing |

## Search, knowledge and facts

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `search_model_away` | warn | The model for the search does not answer, and new documents wait: `why` | Look at this model. Words are still found ([search.md](search.md#when-something-is-wrong)) |
| `search_index_failed` | warn | New documents were not taken into the search | Nothing |
| `search_tokens_not_counted` | warn | What the search has cost at the model was not counted | Nothing |
| `index_gave_other_parts` | warn | The index of your company gave parts that nobody had asked for. They are left out | Look at the filter of that index ([company-index.md](company-index.md#who-may-see-a-part)) |
| `own_index_away` | warn | The index in your own database does not answer. Searches go on without it | Look at that database: `code`, `why` ([knowledge-bases.md](knowledge-bases.md#in-a-store-of-your-company)) |
| `own_index_waits` | warn | It takes nothing at the moment. It is tried again after `again_in_ms` | The same, when it goes on |
| `own_index_failed` | warn | The round that writes into it did not work | Nothing |
| `own_index_document_stays` | warn | Your index could not take a document, three times in a row. Nobody finds this document there. The others go on | Look at the log of that database. Change the document, and it is tried again |
| `knowledge_base_failed`, `knowledge_base_measuring_failed`, `knowledge_signal_failed` | warn | The work on a knowledge base did not go on | Nothing |
| `base_measured`, `bases_measured` | warn | With `state: failed`: a measurement was tried several times, and has ended | Begin it again. Look at the model that it uses |
| `source_reading_failed`, `source_news_failed`, `source_rights_not_asked` | warn | The reading of a document system did not go on | Nothing. The page of the source says what is wrong there ([document-systems.md](document-systems.md)) |
| `source_notices_ended` | warn | The system has ended its notices of changes. It is asked every five minutes instead | Nothing. The Runtime asks for new notices within the hour ([document-systems.md](document-systems.md)) |
| `source_right_unknown` | warn | A document has a right of a `kind` that we do not know, so it is shown to nobody | [document-systems.md](document-systems.md#the-rights-come-with-the-document). Tell us the kind |
| `pages_not_looked_at` | warn | The look at the last days of approved pages did not work | Nothing. It comes again in an hour |
| `sources_not_looked_at`, `source_not_looked_at` | warn | The look at what the business map rests on did not work | Nothing. Goes it on, then look at the connection ([map-watch.md](map-watch.md)) |
| `source_changed` | warn | What entries of the business map rest on has changed. `stopped` entries are not used any more | Somebody looks at them on the page of the map ([map-watch.md](map-watch.md)) |
| `knowledge_facts_failed` | warn | The reading of facts from documents did not go on | Nothing |
| `base_facts_paused` | warn | It was paused: `why`, such as a model that is away or a budget | Repair that, and press **Go on** on the page of the knowledge base ([knowledge-facts.md](knowledge-facts.md)) |
| `fact_graph_away`, `fact_graph_waits` | warn | The graph database of your own does not answer. Questions go to our database meanwhile | Look at it: `code`, `why` ([knowledge-facts.md](knowledge-facts.md#in-a-neo4j-of-your-own)) |
| `fact_graph_failed` | warn | The round that writes into it did not work | Nothing |
| `fact_graph_differs`, `fact_graph_disagrees` | warn | Somebody else has changed something in this graph. It is put right again | Let nobody else write into it |
| `fact_graph_stays` | warn | The graph should go, and somebody had changed the connection meanwhile | Take it away again if you still want that |

## The memory of agents

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `memory_deletion_waits` | error | Something that the agents remember should be deleted, and is not yet | Nothing. Goes it on, then go by the `code`: a deletion is a promise ([memory.md](memory.md)) |
| `memory_not_read`, `memory_look_failed`, `memory_kinds_failed` | warn | A round over the memory did not work | Nothing |
| `memory_look_without_agents` | warn | The look could not find out which agents use the memory. That part is missing in it | Nothing. The next look has it |
| `memory_kinds_paused` | warn | The sorting of old entries was paused | Somebody lets it go on, on the page of the memory |
| `memory_service` | warn | With `what: away`: a memory service outside does not answer | Look at it. Agents go on with our memory |
| `memory_service_not_asked`, `memory_service_waits` | warn | It was not asked in time, or what is meant for it waits | Nothing |
| `memory_service_given_up` | warn | Somebody has said that entries there are not deleted by us any more: `left` of them | Delete them there |

## Tests, quality and improving

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `release_tests` | warn | The tests of a release in use do not hold any more: `why`, such as another model | Run them again ([releases.md](releases.md)) |
| `release_tests_failed` | error | Nobody could look whether they still hold | Nothing |
| `case_set_not_made` | warn | Tests from real cases were not made | Ask for them again. Tell us if it stays ([case-tests.md](case-tests.md)) |
| `case_sets_wait` | warn | They could not go on | Nothing |
| `quality_not_judged`, `quality_round_not_judged`, `quality_rounds_wait`, `quality_stopped_here` | warn | A score for real work was not given | Nothing ([quality.md](quality.md)) |
| `asked_tests_not_noted` | warn | The page does not show how far a test for Studio is. The test goes on | Nothing |
| `improving_stops_unread` | warn | Whether somebody has stopped an improvement could not be read | Nothing |
| `agents_not_asked` | warn | The round that asks agents whether they answer did not work | Nothing |
| `agent_not_asked`, `agent_does_not_answer` | warn | One agent was not asked, or did not answer: `code` | [connect-studio.md](connect-studio.md#whether-an-agent-answers) |

## Studio

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `studio_away` | warn | Studio cannot be reached. With `request` Studio finds it in its own log | Agents run without it. Go by the `code` ([connect-studio.md](connect-studio.md#when-something-is-wrong)) |
| `studio_refused` | warn | Studio does not know this Runtime any more | [connect-studio.md](connect-studio.md#when-something-is-wrong) |
| `studio_clock_wrong` | warn | The clock of this server is far from that of Studio | Set it right |
| `studio_failed` | error | The work with Studio ended with a mistake of ours | Nothing. Goes it on, then tell us |
| `studio_numbers_left_out` | warn | Studio does not keep the numbers of so many agents. They are whole here | Nothing |
| `studio_hears_of_some_areas` | warn | There are more areas than Studio takes of one Runtime (`most`). `says` names the first one that it does not hear of | [connect-studio.md](connect-studio.md#when-something-is-wrong) |
| `studio_case_waits`, `studio_case_set_waits` | warn | A case for a test did not get to Studio | Nothing |
| `studio_content_rules_not_taken`, `studio_mail_design_not_taken` | warn | A newer version of the content rules or of the design for emails does not hold here: `why` | The one of before holds. [content-rules.md](content-rules.md), [mail-designs.md](mail-designs.md) |
| `studio_rule_unknown`, `studio_limit_unknown_zone` | warn | A unit asks for a rule or a time zone that this version does not know | Bring the Runtime up to date |
| `studio_rules_not_read` | warn | The rules of the units were not read. Those of before hold | Nothing |
| `studio_model_facts_failed` | warn | Studio does not see which models there are | Nothing |
| `studio_trust_lines_missing`, `studio_trust_not_ours` | warn | The list of keys that Studio signs with was changed by somebody who may not, or a part of it is missing. These keys do not count | Somebody has written into the database, or it is an older one: [connect-studio.md](connect-studio.md) |

## Sealed boxes, browsers and computers

They are lines of the service for the boxes or of the Runtime, as you have installed it ([sealed-box.md](sealed-box.md), [outside-places.md](outside-places.md)).

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `boxes_do_not_work` | warn | No box can be made, so no code of an agent runs: `why` | Repair what it says. It is tried again every 15 seconds |
| `box_broken` | warn | Beside that, something happened that nobody foresaw | Tell us, with `why` |
| `box_not_made` | warn | One box that should wait for work was not made | Nothing |
| `box_not_taken_away` | warn | A box that is over is still there | Nothing. Comes it often, then look at Docker or the cluster |
| `browser_said`, `computer_said`, `workbench_said`, `reader_said` | warn | The program in a box that stays open has written errors before it ended: their kind, where, and how many `characters` | Nothing. Comes it with each box, then tell us |
| `outside_session_not_noted`, `outside_sessions_not_looked_at`, `outside_computer_not_noted`, `outside_computers_not_held`, `outside_acts_not_read`, `outside_act_not_answered` | warn | Something about a computer at a place outside was not written down or not asked | Nothing |
| `outside_session_not_ended` | warn | A computer at a place outside could not be ended, and costs money until then | Nothing. Goes it on, then end it in your account there |
| `outside_file_not_deleted` | warn | A file that a browser there has loaded was not deleted there | Delete it in your account there |

## Numbers, alerts and reports

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `receiver_away` | warn | The system for your traces, numbers or records does not take them: `code` | Look at it. They wait here ([runbook](../runbooks/agent-telemetry-waiting.md)) |
| `events_given_up` | warn | They waited too long, and so many were thrown away | The same. They are still in our record ([telemetry.md](telemetry.md#traces)) |
| `spans_refused` | warn | It takes traces, and refused so many parts of them | Look at its limits ([telemetry.md](telemetry.md#traces)) |
| `telemetry_failed` | error | The round that sends them did not work | Nothing |
| `alerts_failed`, `alerts_connection_not_tested`, `alert_message_not_done` | warn | A look for alerts did not work, or one was not sent yet | Nothing |
| `alert_not_sent` | warn | An alert did not get to somebody: `by` which way, and why | Repair the way, and press **Send a test** ([alerts.md](alerts.md)) |
| `usage_not_looked_at` | warn | What agents cost was not counted | Nothing |
| `usage_rules_failed` | error | After a change of the settings for the cost, it was not counted anew | Change the setting again, or start the program again |
| `reports_failed`, `report_not_done` | warn | A round of the monthly reports did not work | Nothing |
| `report_not_made` | warn | A report was not made | Nothing. Goes it on, then make it by hand ([usage.md](usage.md)) |
| `report_not_sent` | warn | A report did not get to somebody: `by`, `code` | As `alert_not_sent` |

## A Runtime that Nexgile hosts

These lines are in the log of its machine. Who has ordered such a Runtime never sees them: [hosted-runtime-operators.md](hosted-runtime-operators.md#when-something-is-wrong).

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `hosted_waits` | warn | The Runtime does not start yet, because something that it needs is away: `fields` | Repair that. It is tried again |
| `hosted_not_changed` | error | A change did not hold. The Runtime goes on as before | `fields` says which setting is wrong |
| `hosted_not_back` | error | It did not come back after that either, so the machine ends and begins anew | When it goes on: a new machine, and tell us |
| `hosted_broken` | error | The machine ends: `why` | The platform starts a new one. When it goes on, go by `why` |
| `hosted_not_answered` | error | A request to the machine itself was not answered | Nothing |
| `hosted_not_connected` | warn | It did not connect with Studio at the start | Order a new code ([connect-studio.md](connect-studio.md)) |
| `hosted_no_database` | error | The database in the machine does not start | Look at the volume, and at `hosted_database_said` |
| `hosted_database_not_begun` | error | One try to start it did not work | Nothing |
| `hosted_database_said` | warn, error | The database has written an error: `code`, `says` | `full`: make the volume larger. Else tell us |
| `hosted_room_not_measured`, `hosted_work_not_counted`, `hosted_people_not_read`, `hosted_use_not_read`, `hosted_check_failed` | warn | A number for the page in Studio is missing | Nothing |
| `whole_not_measured` | warn | How full this Runtime is could not be measured | Nothing |
| `whole_storage_full` | warn | The storage that the customer has ordered is full: the Runtime takes nothing new in | They delete what they do not need, or order more |
| `whole_too_many_calls` | warn | Programs send more requests in a minute than were ordered. The others hear it and come again | They find the program that asks too often, or order more |
| `whole_no_place_for_person` | warn | Somebody signed in, and all places for people are taken | They take the access of somebody who has left, or order more |
| `hosted_not_exported` | error | The data of a customer was not packed for them | Ask for it again |
| `hosted_files_wait`, `hosted_log_waits`, `hosted_log_not_copied` | warn | The second place does not take copies. The Runtime works on | Look at that place before the volume is full |
| `hosted_log_given_up` | error | Too much waits for the second place, so the changes since the last whole copy are not copied any more. A new whole copy is made | Look at that place at once |
| `hosted_chain_not_begun`, `hosted_copy_not_made` | error | A whole copy was not made | Nothing. After three times you get an email |
| `hosted_files_not_compared` | warn | The files were not compared with those at the second place | Nothing |
| `hosted_log_not_fetched`, `hosted_not_brought_back` | error | A copy could not be brought back | Look at the second place. Another copy can be chosen |
| `hosted_since_not_read` | warn | What was done after the copy could not be read | Ask for the page again |
| `hosted_copy_not_tried`, `hosted_copy_not_good`, `hosted_copy_not_whole` | error | The trial of a copy beside the Runtime did not work, or something is missing in it | The Runtime itself goes on. Look at `step` or the numbers, and try the next copy |

And those of a [Runtime for trials](trial-runtime-operators.md):

| Line | Level | What happened | What to do |
| --- | --- | --- | --- |
| `trial_broken` | error | The machine ends: `part` | The platform makes a new one |
| `trial_not_changed` | error | A change did not hold. It goes on as before | Try it again. Tell us if it stays |
| `trial_not_sent` | error | A release did not get into it | Send it again |
