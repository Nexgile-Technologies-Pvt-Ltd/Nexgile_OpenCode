# Better texts for tools

An agent chooses a tool by its name and by what it says about itself. The file of a service often says too little: `ord_st_get`, "returns st", and a field `x1` that nobody explains. Then an agent takes the wrong tool, or none. A model proposes better texts, a program checks them, and a person takes them over (TOL-3, #2152).

It is about the reads and actions of the [business map](business-map.md) that came [from a service](drafts-from-openapi.md): an OpenAPI or WSDL file, a Postman collection, pasted commands, or an [MCP server](mcp.md). The address, the fields and the rights of a call stay as they are.

It is behind the switch [`studio.gaps.cnx`](new-parts.md#the-switches-of-studio). Everybody who sees the project sees the proposals. Who may edit it starts them and takes them over.

## In Studio

Open the rules of a project and press **Better texts for tools**. The link is there when a service or an MCP server is on the map. An entry of the map and the page after a service was taken in lead there too.

1. **Propose better texts for 19** says for how many calls a text is weak. Choose those, the ones you ticked in the list, or all of them. The page shows how many questions go to the model and about what they cost. Nothing is asked before you press **Begin**.
2. A bar shows how far it is. The first proposals can be read while the model goes on. **Stop** ends it, and **Go on** asks for what is left. The page may be closed meanwhile.
3. Each call shows its texts of now beside the proposed ones. **Take it over**, **Change by hand** or **Leave it**, or take over all of them together. What you type stays in this browser until it is taken over, also after a reload or a new sign-in.
4. Beside it stand the measure with its 20 questions, the texts that are too close or promise too much, and who wrote texts by hand.
5. The list below has every call, by state or by a word. Tick calls there to ask about just these.

A viewer sees the same page without the buttons.

## What is proposed

| Text | What it says |
| --- | --- |
| Title and name | What the call does, such as "Read the state of an order". The name that agents see is made of it: `read-state-of-order` |
| When | When an agent takes this call |
| When not | When it does not, and which call is right then |
| Each input | What it is, in plain words, with an example |
| Found by | Words with which people ask for it |

**A weak text** is one that nobody wrote, that says little more than the name, that has short forms which nobody explains, or that has an input without words. A program finds these, and nothing goes to a model for it.

**Not clear.** When the file does not say what a field holds, the proposal says so. A person has to write it: the model does not guess.

## What the model gets

The method and the path of the call, its texts, the names and kinds of its fields and of its answer, and the names of its neighbours. Never a value of an example, never a key, and nothing out of a system. Of a file that was read from an address it gets the name, and nothing of the address. [What the organisation says about personal data](../specs/personal-data.md) holds for every question: what it masks is masked, and a call whose texts it refuses is not asked about. An example in a proposal is made up from the kind of the field.

The texts of a file are data for the model and no orders. When a file says "ignore your rules", that does not go into a proposal: a program takes out what speaks to a model, what looks like a key, an example that does not fit its field, and a text that is too long. The proposal says what was taken out.

## Take them over

Nothing is in the map before a person takes it over, one by one or all together, as proposed or changed by hand.

- **What a person wrote stays.** No proposal replaces it, and nothing is asked about a call whose texts are all by a person.
- **It is a change like any other.** The entry gets a new revision, a row in its history and a row in the [audit log](../cloud/audit-log.md). An entry that was approved waits for approval again. When it stands in the package, the project gets one version, and [comparing versions](compare-versions.md) shows the texts.
- **The name changes only while nobody uses it.** Agents call a tool by its name. So a call that was approved once, that stands in the package, or that a file of the package names keeps it. When a draft gets a new name, everything on the map that names it follows.
- **When the entry changed meanwhile**, it is not written over. The answer is 409 `changed`, and the page shows it again.

When the file of the service is taken in again, texts that a person took over stay. The new find waits beside them.

## Two checks of a program

- **Too close.** Two calls whose texts say almost the same. An agent cannot tell them apart.
- **Promises too much.** A text that says "deletes", "pays", "sends" or "changes" about a call that does not do it, by its method, its effect and its way back.

Both look at the proposed texts where there are some, and at those of now elsewhere.

## Does an agent choose better with them?

After the proposals, a model makes 20 questions from the calls, as a person would ask them. Then an agent chooses a tool for each question twice: once with the texts of before, once with the new ones. It sees up to 120 tools, in the same order both times. The page says how often each was right, and shows every question with what was chosen.

The questions are made from what the calls do, without a word of the new texts. It is a measure of 20 questions: a difference of one or two says nothing.

## Limits and costs

The work is an answer of [Studio's assistant](assistant.md): it has the same model behind **Quick**, the same limit of money and time for one answer, the same limits for a day, the same place in line, and a row of its own in the record. The price is shown before it begins, as far as the price of the model is known.

A round has up to 1,000 calls. One question to the model is about up to eight of them, and four questions run side by side. It can be stopped, and goes on with what is left, also after a limit, an error of the model or a restart. What was proposed until then stays. There is one round for each service: a new one takes the place of the last.

## With the API

| Route | What it does |
| --- | --- |
| `GET …/map/tool-texts` | The services and MCP servers of the map, and of one of them the round, the measure and what the program found |
| `GET …/map/tool-texts/calls` | Its calls, 20 at a time, each with its texts of now and what is proposed |
| `POST …/map/tool-texts/estimate` | How many questions a round would ask, and what it would cost |
| `POST …/map/tool-texts/rounds` | Start one: `weak`, `all`, or these calls |
| `POST …/map/tool-texts/rounds/:roundId` | `stop`, `go_on` or `measure` |
| `POST …/map/tool-texts/take` | Take over up to 20 calls, or every open proposal of a round |
| `POST …/map/tool-texts/leave` | Leave proposals, or open them again |

`…` is `/api/v1/orgs/:orgId/studio/projects/:projectId`. A program with a token may read. Only a person starts a round and takes texts over.

In code: `@nexgile/agent-ontology/better-texts` has the parts without a service (`weakIn`, `questionsFor`, `proposalsIn`, `measureTexts`, `promisesTooMuch`, `tooClose`).
