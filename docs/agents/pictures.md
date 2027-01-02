# Pictures that a model makes

An agent can have a model make a picture: a drawing for a training page, a sketch of a package, two proposals for a poster. Another model than its own draws it from words. The picture is a file of the case, and everybody who sees it reads that a model made it.

A chart is something else. It shows numbers, so a program draws it: [An agent that calculates with code](calculate.md).

> Tried with a made-up service of each vendor, after their pages of 29 December 2026. What a real account shows is still to be tried ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)).

## Switch it on

It needs three things. When one is missing, the tool does not exist for the agent, and it cannot ask for what it does not have.

1. **The area works with files**: the part **Files** is on, [on the page **New parts**](new-parts.md#turn-a-part-on-and-off) or with `features: [files]` in the [settings of the area](runtime.md).
2. **The area has a model for the role `picture`**, in the [settings of the models](models.md#settings).
3. **The agent may make pictures**: `picture` among the kinds of files that it [writes in its own words](written-files.md#files-that-an-agent-writes). In Studio this is the switch **Write a file** in the panel of the agent.

```yaml
models:
  connections:
    own: { kind: openai-compatible, address: "https://models.example.com/v1", key: { env: MODEL_KEY } }
    drawing: { kind: openai-compatible, address: "https://api.openai.com/v1", key: { env: DRAWING_KEY } }
  areas:
    finance:
      main: { connection: own, model: example-large, prices: { input: "3.00", output: "15.00" } }
      picture: { connection: drawing, model: gpt-image-2.6-flare, pictures: { price: "0.07", quality: medium, mostAtOnce: 2 } }
```

| Field of `pictures` | What it says |
| --- | --- |
| `price` | What one picture costs at most, in US dollars. Take the dearest size of the price list, because this amount counts for each picture, whatever its size. It has to be there |
| `quality` | `low`, `medium` or `high`, for the models of OpenAI. Without it, the vendor chooses |
| `mostAtOnce` | How many an agent can ask for in one call: 1 to 4, and 4 without it |

| Connection | Model | How it is asked |
| --- | --- | --- |
| `openai-compatible` | One of OpenAI, or of a server that makes pictures in the same way | [`POST /images/generations`](https://developers.openai.com/api/reference/resources/images/methods/generate.md) |
| `google-vertex` | One of Google, such as `gemini-3.1-flash-image` | [`generateContent`](https://ai.google.dev/gemini-api/docs/generate-content/image-generation) with a picture as the answer. Google makes one picture for each request, so two proposals are two requests |

`temperature`, `thinking`, `prices`, `next` and the other fields of a model that writes are refused here, each with its reason. A role `picture` from before, without the field `pictures`, writes texts as it always did.

In the package, one line of the agent:

```yaml
write_files: { kinds: [docx, picture] }
```

The same with the kits: `writeFiles: { kinds: ['picture'] }` in TypeScript, `write_files=write_files(kinds=["picture"])` in Python.

On the page **Models**, administrators see which model makes the pictures, what one costs and which agents ask for them. **Test** has one small picture made and says how long it took; it costs as much as a picture. The model is changed in the settings of the area and not on this page.

## What the agent can ask for

The tool is called `make-picture`:

| Field | What it says |
| --- | --- |
| `name` | What the picture is called, without an ending |
| `words` | What is to be seen, up to 4,000 characters. The model that draws knows nothing else of the case |
| `size` | `wide` (3:2) for a page or a slide, `tall` (2:3) for a poster, `square` (1:1) |
| `number` | How many proposals, when somebody is to choose one. Each has its number behind its name |

It hears the number and the size of each file. It does not see the picture, and nobody has looked at it yet. When the vendor made fewer pictures, another shape or another kind of file than asked for, the agent hears that too, and the file has the ending of what it is: `.png`, `.jpg` or `.webp`.

**One of two is chosen** by a person. A step that [asks somebody](approvals.md) and names the files opens them for whoever is asked:

```yaml
- id: choose
  title: Choose the picture
  kind: ask
  to: role:trainer
  question: "Which one goes on the training page? ${steps.draw.output.first} or ${steps.draw.output.second}"
  form:
    - { id: which, label: Which one?, kind: choice, required: true, options: [{ value: first, label: The first one }, { value: second, label: The second one }] }
  deadline: 24h
  stand_in: role:operator
```

A picture with the name of one that is there already is its next version, as with every [file that an agent writes](written-files.md#files-that-an-agent-writes). Versions stand beside each other on the page of the run. They are not compared in words.

## It says that a model made it

- **On every page**: "Picture made by a model, marked as such", in the list of the run, below the picture, with an approval and a question, and in a conversation. Whoever cannot see the picture hears the same.
- **In the file itself**: the property [Digital Source Type](https://iptc.org/news/iptc-publishes-metadata-guidance-for-ai-generated-synthetic-media/) of the IPTC with the value `trainedAlgorithmicMedia`, and the name of the model. It goes along when somebody downloads or sends the file, and programs for pictures show it. When the vendor has signed the file and says it there, the file stays as it came.
- **In the record**: `file.written` with the model, the size in dots and the words from which it was drawn. The words can be deleted with the [personal data](personal-data.md) of the case.

A picture that cannot be marked, because it is damaged or of a kind that no browser shows, is not kept. The agent hears that there is none.

A mark in a file can be taken out by whoever wants to, for example with a photo of the screen. It helps people who are honest. The same mark stands in files and emails with words of an agent, and the page **Files** says of a picture that somebody has whether one of your agents had it made: [A program can see that an agent wrote it](written-by-ai.md).

## Nobody real

**No picture of a person is made by name.** The Runtime looks for names in the words before they leave, also in small letters and in capitals, whatever the area does with names otherwise. The agent hears why, and that it can ask for the picture without the person. A word that the area lists as [`readable`](content-checks.md), such as the name of its own company, is no name here either.

How well that works was measured with 2,914 descriptions that a real model wrote for training pages, in German and in English, with made-up people. Of 800 with a first name and a surname or with a title, 798 were refused. Of 574 with one name alone ("Ravi sits at the desk"), 509 were. Of 1,540 that name nobody, 38 were refused by mistake, mostly for a label such as "Dock Leveler". The agent then hears that a name was found, and can write it in other words.

A description that names nobody ("the tall man from the second floor") is not found. The instructions of the tool forbid it, and the vendor has rules of its own. No rule of ours sees who is on a finished picture.

**When the vendor refuses the words,** the agent hears it, says so in its answer, and the Runtime asks for no other picture in this step. So nobody tries one wording after the other until one gets through. A person can change the words and start again.

## What leaves, and what it costs

The words go through the [content rules](content-checks.md) of the area as everything that goes to a model. What the area hides is left out: the sign for a hidden value says nothing to a model that draws, and would stand on the picture. What the area refuses is not sent. The [labels](models.md#labels) that the agent asks of its model, and the [rules of the organisation](content-rules.md), hold for this model too. When they forbid it, the tool does not exist.

Every picture counts with its `price`, also when the vendor makes it badly:

- The [limits of the agent](agent-step.md) and the [budgets](budgets.md) of the area ask before the call whether there is room for all pictures of it. When there is none, the agent hears it and goes on without a picture.
- A refusal of the vendor costs nothing. A call that was cut off, by a program that stopped or a connection that broke, counts with the most that it can have cost, because nobody knows better.
- The page **Cost** has the model that makes pictures in a line of its own, among the models.

| What happens | What the agent does |
| --- | --- |
| The vendor is away or has too much to do | It waits and asks again, up to five minutes, and 20 seconds in a conversation. Then it hears that there is no picture |
| Somebody [stops](stops.md) the agent, the model or the connection | It waits, and goes on when the stop is over. A picture that was paid for before is not asked for again |
| The program stops in the middle | Another copy goes on. What was kept already is not made again. A picture that the vendor had made and nobody had kept is lost, and is made and counted a second time |
| The key is wrong, or the vendor no longer has the model | It hears that there is no picture, and operators read why under [what they have to repair](runtime.md#what-an-operator-has-to-repair) |

A model that is away, has too much to do, does not take the key or is gone is also said on the page **Models**, and an [alert](alerts.md) tells of it, as with a model that writes.

## Who can open it

Whoever may open every other [file that the agent wrote](written-files.md#who-can-open-it): who may read the values of the run up to this step, whoever decides about an action with the picture, and whoever is asked a question that names it. In another area it does not exist.

## In tests, and while developing

The [tests of a package](tests.md) ask no vendor for a picture. A drawing that is always the same for the same words stands in, costs nothing, and has the mark too. So the tool exists in a test also when the area has no model for it. The same holds when a [recording is played](dev.md). A [try of a draft](try-a-draft.md) asks the real model, as it does for texts.

For developers of the Runtime: `packages/agent-runtime/src/pictures` asks the vendors and puts the mark in, `agent-step/picture-step.ts` is the tool, `written-files` keeps the pictures, and `testing/picture-vendors.ts` is the made-up service. `infra/dev/fake-llm.ts` answers `POST /v1/images/generations` too. A word in square brackets in the prompt asks it for something else: `[refuse]`, `[jpeg]`, `[webp]`, `[fewer]`, `[no_picture]`, or a status such as `[503]`.
