# A project as a file

A project can go to a colleague, to another organisation or into a drawer without Git: you save it as one file, and somebody else takes that
file in. Nothing gets lost on the way. **What is taken in again is the same, byte for byte.**

This page is for the people who build. It needs the switch `studio.gaps.flw`. The other ways are a [copy inside one organisation](projects.md),
[Git](git.md), and a [release](release.md), which is signed, runs in a Runtime and has no notes in it.

## Save the project as a file

Open the project, then its menu, then **Save as a file**. On the page of the workflows the same button is in the bar below the picture. Choose:

| File | For whom |
| --- | --- |
| `.zip` | Everybody. Windows and macOS open it without another program |
| `.tar.gz` | Who works with the command line. It is what `tar -xzf` reads |

The name says what it is: `refund-1.4.0-v12.zip` is the package `refund`, whose head says 1.4.0, in its 12th version. What you have changed and
not saved yet is not in it, and the page says so.

Everybody who may see the project may save it. The [record of the organisation](../cloud/audit-log.md) says who took which version, as what
and how large it was (`studio.version.downloaded`).

**In the file** are all files of that version, also the [notes on the picture](notes.md). **Not in it** are the older versions, comments of a
review, reports of tests, releases, keys of connections (Studio never has them) and who may see the project.

**All projects at once** are in the [export of the organisation](../cloud/leaving.md#what-is-in-the-zip-and-what-takes-it), each as such a file.

**A file with a key in it is never made.** When something in the project looks like a key, a token or a password, Studio names the file and the
line and makes nothing. Whoever gets a file can read all of it, and nobody can take it back.

## Take in a file

| You want | Do this |
| --- | --- |
| A new project | **New project**, then **A file** under **Begin with** |
| A new version of a project that is there | Open the project, then its menu or the bar below the picture, then **Take in a file** |

Choose the file or drop it on the window. It is read in your browser first, and nothing is stored before you press the last button. You see:

- how many files come in, and what they are;
- **what stays out, and why**, each one by its name;
- every mistake with its file and line, as in the [code view](code-editor.md). A draft may have mistakes; a file that nobody can read may not;
- for a project that is there, **the comparison with its newest version**, in words. Files that the project has and the file does not have
  are deleted, and the page says so before.

Then **Make the project** or **Save as a new version**. The version's message names the file. Everything after it is as with any other
version: the rules of the project, its reviews, its tests and its history. A version of before can be brought back.

If somebody saves a version while you look at the comparison, you are told, and nothing is overwritten in silence.

### What a file may look like

| In the file | What happens |
| --- | --- |
| The package at the top, or in a folder, or in a folder of a folder | It is found by its `agent-package.yaml` |
| Two packages side by side | Refused with the names of both folders. Pack the one you want |
| No `agent-package.yaml`, and all files are those of a package | Taken in: a draft can be without a head |
| `__MACOSX`, `.DS_Store`, `Thumbs.db`, `.git` and other files that a system or a program keeps for itself | They stay out, and the page says how many they were |
| `Agents/Reader.YAML`, `skills/tone/skill.md`, `reads/order.yml` | Taken in under the name that a package has for it. The page lists both names |
| A letter with an accent in the name, written in the way of macOS or of Windows | It is the same name |
| A file that no package has, such as `README.pdf` or `src/index.ts` | It stays out, with the reason |
| A link to another file | It stays out |
| A name that leads out of the folder (`../`, `/etc/…`, `C:\…`) | The whole file is refused. Nobody makes such a name by mistake |
| A release (`.tar.gz` with its signature) | Taken in as a draft. The signature stays out: a release is made anew, after its tests |

### Limits

The file has at most 50 MB, the package in it at most 20 MB in 2,000 files, and one file at most 1 MB. A file that says it is small and becomes
large while it is unpacked is refused at that point. Zip files with a password, in several parts, or packed in another way than "deflate" are
refused, each with its own sentence.

## Files of other programs

| File | What Studio makes of it |
| --- | --- |
| BPMN 2.0 (`.bpmn`), as drawing programs for procedures save it | A **draft** of a workflow for each procedure: its steps, its questions, its branches, its timers. What a step does with your systems is not in such a drawing, so every step that needs a decision says so. What could not be taken over stands as a [note](notes.md) at the place |
| DMN 1.x (`.dmn`) | A **draft** of a rule: the decision table with its columns and rows ([decision tables](decision-tables.md)) |
| Everything else | Nothing, and a sentence that says what the file is and what to do with it: a picture, a PDF, an Office file, a flow of another automation program, a definition of a web service |

A draft from another program never runs by itself. It has mistakes on purpose where a person has to decide: which system, which limit, who
approves.

## With the command line

The file is a plain archive. The [kits](kit-typescript.md) and the [command line](command-line.md) work with its folder:

```sh
unzip refund-1.4.0-v12.zip -d refund
nexgile-agents check refund
```

The other way round, pack the folder with whatever you have: `zip -r refund.zip refund` or `tar -czf refund.tar.gz refund`.

## For programs

`GET /api/v1/orgs/{orgId}/studio/projects/{projectId}/versions/{version}/download?as=zip` gives the file. It needs the right to see the project
and the switch. Without a right the answer is 404, as if the project did not exist; with a key in the project it is 409 with `reason: secret`
and the places. A program sends a whole package as a file with `POST …/projects/{projectId}/package`, which checks it and
starts its tests: [From a build server to Studio](build-server.md).
