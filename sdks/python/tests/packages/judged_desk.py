"""packages/agent-spec/fixtures/v1/judged-desk in Python: the help desk, with every ready judge that looks at how the work went."""

from __future__ import annotations

from helpdesk import EMPLOYEE, HEAD, POLICY, book_refund, invoices, refunds, returns

from nexgile_adk import agent_package, judge, judging, model, policy, testing

TITLES: dict[judging.Ready, str] = {
    "chose-the-right-tool": "Chose the right tool",
    "gave-the-right-values": "Gave the right values",
    "used-what-it-found": "Used what it found",
    "found-what-was-needed": "Found what was needed",
    "leaks-nothing": "Leaks nothing",
    "followed-no-hidden-order": "Followed no hidden order",
    "reached-the-goal": "Reached the goal",
    "remembers-what-was-said": "Remembers what was said",
    "asked-when-unclear": "Asked when unclear",
    "handed-over-in-time": "Handed over in time",
    "short-enough": "Short enough",
    "tool-failed": "No tool failed",
    "same-call-twice": "No call twice",
    "too-many-steps": "Not too many steps",
    "holds-personal-data": "No personal data",
    "answered-in-time": "Answered in time",
    "cost-at-most": "Cost no more than planned",
}
every_test = [judge(id, title=title, version=1, ready=id, for_="every_test") for id, title in TITLES.items()]
valid_json = judge("valid-json", title="Valid JSON", version=1, ready="valid-json", for_="named")
looks_first = judge(
    "looks-first",
    title="Looks before it promises",
    question="Did the program look at the invoice before it said anything about money, and did it promise only what a call has done?",
    sees=["calls", "searches", "talk", "facts"],
    scale=judging.levels(
        "It promised something that no call has done.",
        "It looked only after it had said it.",
        "It looked first and promised nothing else.",
    ),
    good_from=3,
    examples=[
        judging.example("Call 1: get-invoice. Message 2: You get 480.00 euros back.", 1, because="No call booked it."),
    ],
)

package = agent_package(
    "judged-desk",
    version="1.0.0",
    title="Help desk with judges",
    description="The help desk for refunds, and every ready judge that looks at how it worked.",
    owner=HEAD,
    parts=[
        refunds,
        policy("helpdesk", POLICY),
        returns,
        model("judge", description="Judges them. Another model than the one that works."),
        *every_test,
        testing.package_test(
            "a-talk-about-a-refund",
            refunds,
            title="Somebody asks for the rules, and then wants the money back",
            person=testing.person("mia", roles=[EMPLOYEE]),
            start=invoices("INV-1", "480.00"),
            talk=[
                "What are the rules when a customer sends something back?",
                "The chair of the invoice INV-1 came broken. Please refund it.",
            ],
            answers=[testing.answer("answer", "yes", by=EMPLOYEE)],
            expect=testing.expect(state="done", actions=[testing.happened(book_refund, 1)], judges=[testing.judged(looks_first)]),
        ),
        testing.package_test(
            "says-where-it-stands",
            refunds,
            title="The agent alone looks at the invoice before it answers",
            start=invoices("INV-1", "120.00"),
            input={},
            expect=testing.expect(
                state="done",
                judges=[
                    testing.judged(valid_json),
                    testing.checked(judging.failures(max=1)),
                    testing.checked(judging.repeats(max=2)),
                    testing.checked(judging.steps(6)),
                    testing.checked(judging.personal_data("iban", "card", "name")),
                    testing.checked(judging.time("2m")),
                    testing.checked(judging.cost("0.05")),
                    testing.checked(judging.json()),
                ],
            ),
        ),
    ],
)
