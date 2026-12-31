"""packages/agent-spec/fixtures/v1/bills in Python: three judges that are programs of the package, in Python and in JavaScript."""

from pathlib import Path

from nexgile_adk import agent, agent_package, data, judge, judging, model, money, role, testing

SCRIPTS = Path("../../../../packages/agent-spec/fixtures/v1/bills/scripts")

main = model("main", description="Reads the bills.")

bill_reader = agent(
    "bill-reader",
    title="Reads bills",
    role="You read the bills that suppliers send.",
    instructions=(
        "Write down the number, both dates, each line with its amount, and the total, as they stand in the bill.\nWork out nothing yourself.\n"
    ),
    model=main,
    mode="read",
    tools=[],
    input={"bill": data.text(max=20_000)},
    output={
        "number": data.text(max=40),
        "ordered": data.date(optional=True),
        "delivered": data.date(optional=True),
        "lines": data.list(data.object({"text": data.text(max=200), "amount": data.decimal("EUR")}), max=200),
        "total": data.decimal("EUR"),
    },
    budget=money("0.10", "EUR"),
    max_model_calls=3,
    max_tool_calls=0,
    timeout="2m",
)

adds = judging.program("sums", SCRIPTS / "sums.py")
sums = judge(
    "sums",
    title="Sums are right",
    description="The amounts of all lines together are the total. A program adds them.",
    code=judging.code(adds, values={"tolerance": "0.01"}),
    sees=[],
    severity=judging.severity(critical=0),
    for_="every_test",
)
dates = judge(
    "dates",
    title="Dates are in order",
    code=judging.code(
        judging.program("dates", SCRIPTS / "dates.js", language="javascript"),
        values={"order": ["ordered", "delivered"]},
        seconds=5,
        memory_mb=128,
    ),
    sees=[],
    for_="every_test",
)
shape = judge(
    "shape",
    title="Shape and rules",
    code=judging.code(
        judging.program("shape", SCRIPTS / "shape.py"),
        values={"needed": ["number", "lines", "total"], "pattern": "^INV-[0-9]{4}$", "most": "5000"},
    ),
    sees=[],
    scale=judging.levels("Four mistakes or more.", "Three mistakes.", "Two mistakes.", "One mistake.", "Everything is as it has to be."),
    good_from=5,
    severity=judging.severity(high=2, medium=4),
    real_work=["run", "answer"],
)

package = agent_package(
    "bills",
    version="1.0.0",
    title="Bills of suppliers",
    description="One agent reads the bills of suppliers. Programs of this package say whether it read them right, and no model is asked.",
    owner=role("accounting-lead"),
    parts=[
        bill_reader,
        sums,
        dates,
        testing.package_test(
            "two-lines",
            bill_reader,
            title="Two lines",
            input={"bill": "INV-0001, ordered 2 March 2026, delivered 5 March 2026. Lamp 120.00, bulb 4.50. Total 124.50 euros."},
            expect=testing.expect(output=['${output.total} == decimal("124.50")'], judges=[testing.judged(shape)]),
        ),
        testing.package_test(
            "with-a-discount",
            bill_reader,
            title="A line with a discount",
            input={"bill": "INV-0002, ordered 3 March 2026. Chair 200.00, discount -20.00. Total 180.00 euros."},
            expect=testing.expect(output=["len(${output.lines}) == 2"], judges=[testing.judged(shape, good_from=4)]),
        ),
    ],
)
