# Scripts: a step with your own code

Some work is a few lines of code: the days between two dates, a claim of half a percent a day, a list in another order. A step of the kind `script` runs such lines. They are a file of the package, `scripts/<id>.py` or `scripts/<id>.js`, so they are checked, compared, released and tested like everything else in it.

A script runs in a [sealed box](sealed-box.md) and nowhere else: without a network, without a secret, and without a way to change anything outside. When there is no box, the step fails and says so. It never runs in another way.

Look first at the other steps: [`data`](reshape-data.md) sorts, groups and adds up without code, `rule` decides with a table, and a [worker](workers.md) runs what needs your network, your accounts or packages of your own.

## Write one

```python
from datetime import date
from decimal import Decimal, ROUND_HALF_UP


def run(input):
    due = date.fromisoformat(input["due"])
    came = date.fromisoformat(input["came"])
    days = max((came - due).days, 0)
    # Half a percent of the value for each day, as the contract says it.
    claim = Decimal(input["value"]) * days * Decimal("0.005")
    return {"days": days, "claim": claim.quantize(Decimal("0.01"), ROUND_HALF_UP)}
```

The function `run` gets the input of the step and gives its result. In JavaScript it is `export function run(input) { … }`. Both may be `async`. The [step](package-format.md#scripts) says the shape of the input under `input`, where its values come from under `with`, and the shape of the result under `output`.

- Everything in the file runs, also what stands below `if __name__ == "__main__":`. So a trial of your own does not belong there.
- What the script prints stands in the [record](record.md), for those who may see the case. It goes to no other step.
- A script is the same for every case, and remembers nothing. When a run goes on after a stop in the middle, a script whose result was not written down yet runs once more.

## In Studio

In the picture of a [project](projects.md), press "+" and choose **Code**. The step gets a file of its own at once. Its form has

- the text, with the colors of the language. Behind `input["` a list shows the fields of the step's input, and what the check finds stands below
  the text with the way to its line;
- one line with what holds for it: `2 s · 128 MB · no network · no files`;
- **Try it**. The values of the last try are filled in, those of a try of this step alone or those that the step got in a try of its workflow.
  One press saves what was typed, runs the script in a box of an [area for tests](try-a-draft.md#one-step-with-code-alone), and shows the result,
  what was printed, and an error with the way to its line. The words of the language name only lines of your file. When the code has changed since, the page says so.

The same step can be tried on the page **Try it** of the project. In the view **Code** the file is one like every other.

This part of Studio is behind the switch `studio.gaps.sbx`. A package that has a script shows and runs it in any case.

## On your machine

[`nexgile-agents test`](tests.md#scripts) and [`nexgile-agents dev`](dev.md#scripts) run the scripts of a package in a sealed box, as in production.
Docker is enough: when a step has code, they start the service that makes the boxes beside the Runtime, and stop it at the end.

```sh
nexgile-agents test deliveries
```

- The first start downloads the image of the box, `ghcr.io/nexgile-technologies-pvt-ltd/agent-box` in the version of your command line.
  `NEXGILE_DEV_BOX_IMAGE` names another one, such as one that you [built](sealed-box.md#for-developers).
- The boxes are containers without rights. When your Docker has gVisor (`runsc`), the boxes have its walls.
- **Without Docker**, name a service that runs somewhere else in `.nexgile-dev.yaml`: `boxes: { address: "https://boxes.example.com", key: { env: BOXES_KEY } }`.
- With neither of them, the command ends and says how to get a box. Tests that run no script need none: `--only` runs them.
- A replay of a [recording](dev.md#show-a-colleague-what-you-saw) runs the scripts again, so it needs Docker too.

## What it gets and what it gives

The input is JSON, with the values that the business systems gave. A day is a text such as `"2027-03-01"`, and an amount is a text such as `"120.00"`: `Decimal(input["value"])` keeps every cent, `float(…)` does not.

The result becomes JSON as well:

| The script gives | The result has |
| --- | --- |
| A text, a whole number, true or false, `None` or `null` | The same |
| `Decimal("1200.50")` | `"1200.50"`, a text, as an amount is one |
| `date(2027, 3, 1)` | `"2027-03-01"` |
| A `datetime` with a time zone, a `Date` of JavaScript | `"2027-03-01T08:00:00+00:00"` |
| A list or a tuple, a `dict` or an object | The same, with everything in it |
| A whole number or a series of `numpy` or `pandas` | The number, or a list |
| A number with a fraction, such as `0.1` | An error: such a number loses digits, and the format has none. Give a `Decimal`, or a text such as `f"{share:.2f}"` |
| `NaN` or an endless number, a day that is none | An error, with the name of the field |
| A `datetime` without a time zone | An error: nobody could say which moment it is |
| A whole number with more than 15 digits | An error: give it as a text |
| A `set`, a table of `pandas`, an object of a class of your own | An error: make a list or a `dict` of it, such as `table.to_dict("records")` |

Then the result has to fit the shape under `output`, as the answer of every step. A field that the shape does not name is left out, and nothing of it is kept. A result may be as large as every other value of a run: 20 million characters.

What the area [hides](content-checks.md) comes to the script as its true value, so that it can calculate with it. In the result, in what it prints and in its errors, a sign takes its place again.

## What it can use

The standard library of Python 3.12 or of Node.js 22, and for Python the [packages of the box](sealed-box.md#the-packages), such as `pandas` and `numpy`. There is no way to add another one, and no `pip` and `npm`. The check of the package reads every `import` and says what is not there, before the release.

A script cannot reach a system, not even with the standard library: read with a step of the kind `read`, and hand it the values. It leaves no files behind. Its result is what `run` gives.

What needs more is a job for a [worker](workers.md): a program of your own, on your machines, with your packages, your network and your accounts.

## Limits

```yaml
limits: { seconds: 2, memory_mb: 128 }
```

| Limit | When nothing is said | At most |
| --- | --- | --- |
| `seconds` | 10 | 600 |
| `memory_mb` | 256 | 4,096 |

The service that makes the boxes has limits of its own, and a step that asks for more is refused. A script that reaches a limit is ended, and the step fails with the name of the limit: `code_time`, `code_memory`, `code_disk`, `code_output`, `code_processes`.

## When it does not work

| Code | What has happened |
| --- | --- |
| `input` | The input does not fit the shape under `input`. No box was asked for |
| `script_failed` | The script ended with an error. The problem names the line and the kind of the error, such as `KeyError`. Its words stand in the record alone, because they can hold values of the case |
| `script_result` | The result is no JSON, or has another shape. The problem names the field |
| `script_no_result` | The script ended before `run` gave a result, for example with `sys.exit()` |
| `code_time`, `code_memory` and the others | It reached a limit |
| `code_files` | It wrote a file |
| `code_not_here`, `code_not_allowed` | The area has no sealed boxes, or no administrator has [allowed code there](sealed-box.md#allow-it-in-an-area) |
| `code_no_box`, `code_busy`, `code_lost` | The box could not be had, or broke |

A mistake of a script comes again each time, so only the last three are tried again, as often as `retry` says. `on_failure` says what happens after that, as for every step. An operator can let the step go again in the Console.

## What the check finds

The check of a package reads a script and never runs it. It finds text that is no Python or no JavaScript, a missing `run`, an `import` that the box does not have, a field of the input that is not in its shape, and a result that cannot fit. [Its codes](checks.md#scripts) say how each one is repaired. That the sum is right shows only a try, or a [test](tests.md).

## Who has to look at it

A script is code, so a second person has to read it before a release. The same holds for the [program of a judge](judges.md#a-program-of-your-own), which stands in the same folder. Every change of a script, and of the step that runs it, stands in the comparison of two versions as a change that has to be looked at. It is never counted as a small one.
