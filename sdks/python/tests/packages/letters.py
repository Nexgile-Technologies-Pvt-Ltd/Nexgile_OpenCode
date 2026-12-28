"""packages/agent-spec/fixtures/v1/letters in Python: two workflows that remember something from one run to the next one.

Their steps `remember` have every way to work with a value that is kept.
"""

from __future__ import annotations

from collections.abc import Mapping

from nexgile_adk import Steps, Value, agent_package, data, kept, role, start, testing, workflow
from nexgile_adk.expr import all_of, any_of, is_missing, length, max_of, none_of, pick, sort, where

CUSTOMER = data.text(title="Customer", min=1, max=40)

last_letter = kept("last-letter", description="The number of the last letter that a run has done.", holds=data.integer(), keep="400d")
seen = kept(
    "seen", description="A letter that was scanned twice has two numbers and one fingerprint.", entries=data.text(max=200), keep="90d"
)
letters_of_customer = kept(
    "letters-of-customer", description="How many letters came from this customer. After a quiet year it begins again.",
    holds=data.integer(), begin=0, key=lambda c: c.input.customer, keep="365d",
)  # fmt: skip
customers = kept(
    "customers", description="Everybody who has written so far.", holds=data.list(data.text(max=40), max=1000), begin=[], keep="400d"
)


@workflow(
    "one-letter",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={
        "number": data.integer(title="Number of the letter"),
        "customer": CUSTOMER,
        # after two customers have become one
        "formerly": data.text(title="The number that the customer had before", min=1, max=40, optional=True),
    },
    kept=[letters_of_customer, customers],
    deadline="1h",
)
def one_letter(w: Steps) -> Mapping[str, Value]:
    before = w.remember(
        "before", letters_of_customer, key=w.input.formerly, forget=True,
        title="Take over what is kept under the old number", when=none_of(is_missing(w.input.formerly)),
    )  # fmt: skip
    w.remember(
        "take-over", letters_of_customer, add=before.output.before,
        title="Count the letters of the old number too", when=none_of(is_missing(before.output.before)),
    )  # fmt: skip
    count = w.remember("count", letters_of_customer, add=1, title="One more letter of this customer")
    known = w.remember("known", customers, put=w.input.customer, title="Has this customer written before?")
    answer = w.choose("answer", title="What to say")
    with answer.when("first", none_of(known.output.wasThere), title="The first letter"):
        w.end("first-letter", id="welcome", title="Welcome", message=f"{w.input.customer} writes for the first time.")
    with answer.otherwise():
        message = f"This is letter {count.output.value} of {w.input.customer}."
        w.end("known-customer", id="again", title="Somebody we know", message=message)
    return {"letters": count.output.value}


LETTER = data.object({
    "number": data.integer(title="Number"),
    "customer": CUSTOMER,
    "print": data.text(title="Fingerprint of the paper", min=1, max=200),
})  # fmt: skip


@workflow(
    "letters-of-a-day",
    description="The post room sends all letters that lie there. Those of earlier runs are among them.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.run.id,
    case_keep="30d",
    triggers=[start.manual("by-hand"), start.api("from-the-post-room")],
    input={
        "letters": data.list(LETTER, title="The letters that lie there", max=200),
        "onceMore": data.list(
            data.text(min=1, max=200), title="Fingerprints of letters that have to be done once more", max=20, optional=True
        ),
        "fromTheBeginning": data.boolean(title="Begin with the first letter again", optional=True),
    },
    kept=[last_letter, seen],
    deadline="1h",
)
def letters_of_a_day(w: Steps) -> Mapping[str, Value]:
    from_the_beginning = w.input.fromTheBeginning
    again = w.remember(
        "begin-again", last_letter, forget=True,
        title="Forget where the last run stopped", when=all_of(none_of(is_missing(from_the_beginning)), from_the_beginning),
    )  # fmt: skip
    with w.each(
        "ask-for-again", w.input.onceMore, at_once=5, max=20,
        title="Letters that have to be done once more", when=none_of(is_missing(w.input.onceMore)),
    ) as asked_for:  # fmt: skip
        w.remember("not-seen", seen, forget=asked_for.item, title="Forget that it was there")
    now = w.remember("now", last_letter, look=True, title="Where did the last run stop?", after=[again, asked_for])

    in_order = w.data("sorted", title="Take the letters after the last one")
    is_new = any_of(is_missing(now.output.value), in_order.item.number > now.output.value)
    marked = in_order.each("marked", w.input.letters, {"is_new": is_new})
    new = in_order.result("new", sort(where(marked, "is_new", "==", True), "number"))
    in_order.result("count", length(new))

    with w.each("each-letter", new, at_once=5, max=200, title="Each new letter") as letter:
        was_seen = w.remember("seen-before", seen, put=letter.item["print"], title="Was this one here before?")
        w.workflow(
            "work", one_letter, {"number": letter.item.number, "customer": letter.item.customer},
            title="Do the letter", when=none_of(was_seen.output.wasThere),
        )  # fmt: skip
        letter.gives({"wasThere": was_seen.output.wasThere})
    furthest = w.data("furthest", {"last": max_of(pick(new, "number"))}, title="How far this run came", when=length(new) > 0)
    twice = length(where(letter.output, "wasThere", "==", True))
    found = w.data("found", {"twice": twice}, title="Count those that were here before")
    keep_last = w.remember(
        "keep-last", last_letter, set=furthest.output.last, only_if=now.output.value,
        title="Keep how far this run came", description="When another run came further in between, this step fails, and nothing is written over.",
        when=none_of(is_missing(furthest.output.last)),
    )  # fmt: skip
    with keep_last.on_failure(then="stop"):
        w.end("overtaken", title="Another run was faster", message="Another run came further, so nothing is written over.")
    w.end("done")
    return {"taken": in_order.output["count"], "twice": found.output.twice}


def one(number: int, customer: str, print: str) -> dict[str, Value]:
    return {"number": number, "customer": customer, "print": print}


package = agent_package(
    "letters",
    version="1.0.0",
    title="Letters of a day",
    description="Takes the letters that came after the last run, does none of them twice, and knows who writes for the first time.",
    owner=role("post-room-lead"),
    parts=[
        letters_of_a_day,
        testing.package_test(
            "the-first-run",
            letters_of_a_day,
            title="The first run takes all letters",
            input={"letters": [one(1, "C-1", "paper-a")]},
            expect=testing.expect(
                result="done",
                kept=[
                    testing.kept(last_letter, 1),
                    testing.kept_list(seen, has=["paper-a"]),
                    testing.kept(letters_of_customer, 1, workflow=one_letter, key="C-1"),
                    testing.kept(customers, ["C-1"], workflow=one_letter),
                ],
            ),
        ),
        testing.package_test(
            "after-the-last-one",
            letters_of_a_day,
            title="Letters of earlier runs are left alone",
            kept=[
                testing.kept(last_letter, 107),
                testing.kept_list(seen, has=["paper-a"]),
                testing.kept(letters_of_customer, 4, workflow=one_letter, key="C-1"),
                testing.kept(customers, ["C-1"], workflow=one_letter),
            ],
            input={
                "letters": [one(107, "C-1", "paper-0"), one(109, "C-1", "paper-a"), one(108, "C-1", "paper-b"), one(110, "C-2", "paper-c")]
            },
            expect=testing.expect(
                result="done",
                output=[lambda c: c.output.taken == 3, lambda c: c.output.twice == 1],
                kept=[
                    testing.kept(last_letter, 110),
                    testing.kept_list(seen, has=["paper-a", "paper-b", "paper-c"], has_not=["paper-0"]),
                    testing.kept(letters_of_customer, 5, workflow=one_letter, key="C-1"),
                    testing.kept(letters_of_customer, 1, workflow=one_letter, key="C-2"),
                    testing.kept(customers, ["C-1", "C-2"], workflow=one_letter),
                ],
            ),
        ),
        testing.package_test(
            "from-the-beginning",
            letters_of_a_day,
            title="Somebody lets it begin again",
            kept=[testing.kept(last_letter, 107), testing.kept_list(seen, has=["paper-a", "paper-b"])],
            input={
                "letters": [one(3, "C-1", "paper-a"), one(4, "C-1", "paper-b")],
                "onceMore": ["paper-a"],
                "fromTheBeginning": True,
            },
            expect=testing.expect(
                result="done",
                output=[lambda c: c.output.taken == 2, lambda c: c.output.twice == 1],
                kept=[
                    testing.kept(last_letter, 4),
                    testing.kept_list(seen, has=["paper-a", "paper-b"]),
                    testing.kept(letters_of_customer, 1, workflow=one_letter, key="C-1"),
                    testing.kept(customers, ["C-1"], workflow=one_letter),
                ],
            ),
        ),
        testing.package_test(
            "two-numbers-become-one",
            one_letter,
            title="The letters of the old number are counted too",
            kept=[testing.kept(letters_of_customer, 6, key="C-7"), testing.kept(customers, ["C-7", "C-1"])],
            input={"number": 12, "customer": "C-1", "formerly": "C-7"},
            expect=testing.expect(
                result="known-customer",
                output=[lambda c: c.output.letters == 7],
                kept=[testing.kept(letters_of_customer, None, key="C-7"), testing.kept(letters_of_customer, 7, key="C-1")],
            ),
        ),
    ],
)
