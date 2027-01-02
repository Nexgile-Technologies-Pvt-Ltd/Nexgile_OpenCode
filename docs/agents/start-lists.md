# A run for each line of a table

Somebody has a list of 300 lines in Excel: the orders that a supplier delivered too late, the employees who get a new contract. For each line the same workflow shall run. Nobody has to press **Start** three hundred times, and nobody has to write a program.

It is the part `start_lists` of the Runtime. An administrator [turns it on](new-parts.md#turn-a-part-on-and-off) for an area, or the settings file names it: `features: [start_lists]`.

## Begin one

1. Open **Starts** in the Console, press **Start** at a workflow that people start by hand, and then **For each line of a table**.
2. **Give the table.** Choose a file, drop it there, or copy the cells in your spreadsheet and paste them. It can be a file of Excel (`.xlsx`, `.xlsm`) or CSV. Files of an old Excel (`.xls`) and of OpenDocument (`.ods`) are read where the installation has the [service that opens them](files.md#files-of-old-office-programs). The file is read and not kept.
3. **Look at the columns.** The headings are compared with the fields of the form, and with their names in the package. Choose another column where that is not right, or write a value that is the same for every line.
4. **Look at what would begin.** Here stand how many runs begin, which lines do not fit and why, which lines belong to the same case, and which cases have their run already. Of the first lines you see what their runs would get. Nothing has begun yet.
5. Put a wrong cell right on the page, or leave its line out. Your file stays as it is.
6. Choose how many begin, and press **Start … runs**.

With more than ten lines the page proposes to begin with five: look at these runs, and then press **Go on** on the page of the list. Nothing else begins before that.

### How the cells are read

| In the table | What the run gets |
| --- | --- |
| `1.234,50`, `1,234.50`, `1234.5` | the number 1234.50. Whether the comma or the point stands before the cents is read from the whole column. When nothing says it for certain, the page says so, and you choose |
| `31.12.2026`, `12/31/2026`, `2026-12-31`, a day of Excel | the day. Also here the whole column says which number is the month, or you do |
| `1.234,50 €`, `EUR 1,234.50` | the amount, when the field is one in euros. An amount in another currency does not fit |
| `yes`, `no`, `ja`, `nein`, `x`, `1`, `0` | yes or no, where the field asks for that |
| several values with a semicolon between them, or each on a line of its cell | each of them, where the field takes several. Numbers and fixed answers can also have commas between them |
| one of the answers that the form has, with capital letters or without | this answer |
| a time without a time zone, such as `31.12.2026 14:30` | this time by the clock of the workflow |
| an empty cell | nothing. Where the field has to be filled in, the line does not fit |
| `4.01235E+15` | nothing: the spreadsheet has cut the digits of a long number, such as that of a card or a parcel. The line says so |
| a formula | its last result. Without one the line says so: open the file in its program and save it |

**Lines that a filter hides** are left out, and the page says how many there are. Whoever filters a table for the open orders and gives the file does not want the others. One box takes them too.

**What a table cannot fill:** a field that takes a file, and one with lines of its own, such as the parts of an order. When the workflow needs such a field, its runs have to be started one by one or [by a program](starts.md#a-person-or-a-program-over-the-api).

A list has at most 2,000 lines, 200 columns and 25 MB. The page says how many lines stand behind that.

## While it goes on

The page of the list says how many lines are through, and how the others stand.

| How a line stands | What it means |
| --- | --- |
| Not begun yet | its turn comes, or the list waits |
| Under way | its run works |
| Waiting, such as for a person | its run waits for an approval, an answer or a moment. Somebody finds it in their inbox |
| Done, Failed, Broken off | its run is over. After a [repeat](repeat.md) it is the newest one that counts |
| No run began | it does not fit, or something said no. The reason stands beside it |
| Left out | somebody has stopped the list before its turn |

The runs of a list work twenty at a time. Runs that wait for a person do not count, so an approval of today does not hold up the rest. The [limits of the start](starts.md#limits-and-the-line), the [budgets](budgets.md) and the [stops](stops.md) count as for every other run.

**Each line begins once.** The line and its run are written down together. So it makes no difference whether the browser is closed, a program of the Runtime is killed in the middle or somebody presses the button twice. A line whose case has its run already begins nothing, and its run is the one that is there ([One run for each case](starts.md#what-happens-at-every-start)).

**Nobody is asked less because there are many.** Each run asks for its own yes where its package wants one. People can [decide some of them together](approvals.md#what-a-person-can-say).

### When the list waits

| Why | What to do |
| --- | --- |
| The first lines have begun, as you wanted it | Look at their runs. Then **Go on** or **Stop it** |
| Somebody has pressed **Hold it** | **Go on**, when it is time |
| Ten runs failed one after the other, or ten lines were refused | The next ones would be too. Look at one of them, and have the cause put right. Then **Go on** |
| The workflow does not start now: it was taken back, its budget is used up, or an area is stopped | Once the cause is gone, **Go on** |
| The person who began it may not start this workflow any more | Each run begins with the rights that this person has at that moment. Give them the role back, or stop the list and let somebody else begin one with the lines that are left |
| [The database came back from a copy](restore.md) | Lines that began after the copy was made stand there as not begun, and would begin a second time. Look into your systems for what was done. Then **Go on**, or stop it and begin another list with the lines that are left |
| The key for its lines is lost | Nobody can read them any more. Stop the list, and begin another one with the table |

Whoever has begun the list gets [an email](approvals.md#emails) when it waits and when it is over. A list that waits for 30 days is over: nobody knows then whether its lines are still right.

**Stop it** ends the list. What has not begun never does, and what stood in those lines is deleted at once. The runs that are there go on, because some of them may have booked something already. Break them off [on their own pages](console.md) if you want that.

## The table back

On the page of a list, **The table with what came of it** gives a file for Excel or CSV. It has every line of your table in its order, with

- the values that its run began with, in your columns,
- how it stands, and why no run began or what does not fit,
- the number of its case, when its run was over, what it cost, and the address of its page,
- what the run has given at its end: one column for each field of the `output` of the workflow.

It can be fetched at any time, also while the list goes on. Who may not read the values of a run finds these cells empty. A text that begins like a formula is written so that no spreadsheet calculates it.

## Who may do what

| Who | What |
| --- | --- |
| Operators and builders | begin a list with every start by hand, see every list of the area, hold it, let it go on and stop it |
| Whoever has a role that [a start is open to](starts.md#for-people-who-are-no-operators) | begin a list with this start, and see only their own lists |
| Auditors, administrators and approvers | see every list, as they see every run |

When the runs work [in the name of a person](person-access.md), only this person lets the list go on. Everybody who may hold runs can hold and stop it.

An [access key](runtime.md#access-keys) cannot begin a list: a program starts its runs [one by one](starts.md#a-person-or-a-program-over-the-api) and needs no table. The pages for employees, which only show what they have asked for, do not have it either.

## What is written down, and for how long

- **Before the button is pressed: nothing.** Neither the file nor the check of it.
- **The lines** lie in the database, encrypted with a key of the list. A line is deleted in the moment in which its run begins: from then on its values belong to the run, and go [when the run goes](record.md). Those of a list that is stopped or over are deleted at once.
- **Of a list stay** its name, the headings of its table, who began it, and of each line its run or the reason why none began. They go with the [records of the area](record.md). What a check of the area has said about a line goes after 30 days, because its words can name somebody.
- **The record of the area** says who began, held, stopped a list and who took its file: `start_list.begun`, `.held`, `.went_on`, `.stopped`, `.ended` and `.saved`. None of them has a value of the table.
- **When somebody asks for their data,** the program [finds the lines](requests-of-people.md#where-the-program-looks) that still wait, too. One that is deleted there never begins, and the record of the area says so: `start_list.line_deleted`.

Give a list a name that says what it is and not whom it is about: it stands in the list of all lists.

## With a program

All routes are under `/api/v1/areas/<area>` and take people who are signed in, and no key. [The API](runtime-openapi.json) has every field.

| Route | What it does |
| --- | --- |
| `POST …/start-lists/read?name=orders.xlsx&headings=yes` | The file is the body. Answers the sheets with their headings and lines. Keeps nothing |
| `POST …/start-lists/check` | `{ start, columns, lines, fields?, writing? }`. What would begin, and what does not fit |
| `POST …/start-lists` | The same with `id`, `name`, and `first`, `leavesOut`, `connections`, `class` where they are needed. Begins the list. The same `id` twice is one list |
| `GET …/start-lists?state=open` | The lists, the newest first |
| `GET …/start-lists/<list>` | One, with how many lines stand how |
| `GET …/start-lists/<list>/lines?state=failed,refused&after=200` | Its lines |
| `POST …/start-lists/<list>/hold`, `/go-on`, `/stop` | As the buttons |
| `GET …/start-lists/<list>/file?as=xlsx&language=de` | The table back |
| `GET …/runs/<run>/start-lists` | Of which line of which list a run is |

Headers that a caller sends along for the [systems](starts.md#headers-that-go-on-to-the-systems) are not passed on to the runs of a list, because these begin when nobody calls.

`packages/agent-runtime/src/start-lists` has the two halves: `lines.ts` turns a table into inputs and asks nobody, `desk.ts` keeps the list and begins its lines. `apps/agent-runtime/src/start-lists-part.ts` runs it in every copy of the program.
