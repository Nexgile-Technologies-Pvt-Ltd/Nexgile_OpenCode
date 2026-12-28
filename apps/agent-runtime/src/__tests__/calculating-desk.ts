/**
 * The help desk with an agent that calculates with code (SBX-3): `refunds` does it in a conversation, and `analyst` in the workflow `figures`. Its
 * programs run as processes of this machine behind the real service of the boxes.
 */
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import type { installedRelease } from './installed-release.ts'
import { answeringBoxes } from './made-up-boxes.ts'
import { helpdeskFiles } from './helpdesk.ts'

/** A picture of one point. */
export const POINT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
/** Writes a chart and a table with so many rows. */
export const chartAndTable = (rows = 3, name = 'spend'): string =>
  `import base64\nopen("${name}.png", "wb").write(base64.b64decode("${POINT}"))\nopen("${name}.csv", "w").write("supplier;amount\\n" + "".join(f"S{n};{n}.50\\n" for n in range(${rows})))\nprint("sum", sum(n + 0.5 for n in range(${rows})))`

/** The same with bars that somebody can see, drawn without a library: the machine of a test has none. */
export const barsAndTable = (rows: number, name = 'Spend by supplier'): string => `import struct, zlib
amounts = [round(20 + 37.5 * ((n * 7) % 11) + n / 4, 2) for n in range(${rows})]
wide, high = 640, 320
lines = [bytearray(b"\\xff" * wide * 3) for _ in range(high)]
step = (wide - 40) // min(len(amounts), 24)
for n, amount in enumerate(amounts[:24]):
    for y in range(high - 20 - int(amount / max(amounts) * (high - 60)), high - 20):
        for x in range(20 + n * step, 20 + n * step + max(step - 6, 2)):
            lines[y][x * 3 : x * 3 + 3] = b"\\x0f\\x76\\x6e"
part = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
with open("${name}.png", "wb") as file:
    file.write(b"\\x89PNG\\r\\n\\x1a\\n" + part(b"IHDR", struct.pack(">IIBBBBB", wide, high, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(b"".join(b"\\0" + bytes(line) for line in lines))) + part(b"IEND", b""))
with open("${name}.csv", "w") as file:
    file.write("supplier;city;amount\\n" + "".join(f"Supplier {n + 1};Köln;{amount:.2f}\\n" for n, amount in enumerate(amounts)))
print(f"{sum(amounts):.2f}")
`

const ANALYST = `id: analyst
title: Analyst
role: You answer questions about numbers.
instructions: Answer the question.
model: main
mode: read
tools: []
calculate: { seconds: 20, memory_mb: 300 }
input: { type: object, properties: { question: { type: string, maxLength: 1000 }, file: { type: string, format: file } }, required: [question] }
output: { type: object, properties: { answer: { type: string, maxLength: 5000 } }, required: [answer] }
budget: { money: { amount: "1.00", currency: EUR } }
max_model_calls: 10
max_tool_calls: 10
timeout: 5m
`
const FIGURES = `id: figures
title: Figures
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual, open_to: [role:employee] }, { id: from-outside, kind: api, limit: { at_once: 50 } }]
input: { type: object, properties: { question: { type: string, maxLength: 1000 }, file: { type: string, format: file } }, required: [question] }
steps:
  - { id: figures, title: Figures, kind: agent, agent: analyst, with: { question: "\${input.question}", file: "\${input.file}" } }
output: { answer: "\${steps.figures.output.answer}" }
deadline: 1d
`

export const withCalculating = (): Parameters<typeof installedRelease>[1] => ({
  files: new Map([...helpdeskFiles(), ['agents/analyst.yaml', new TextEncoder().encode(ANALYST)], ['workflows/figures.yaml', new TextEncoder().encode(FIGURES)]]),
  change: { 'agents/refunds.yaml': ['knows: [object:invoice]', 'calculate: { seconds: 20 }\nknows: [object:invoice]'] },
})

export async function calculatingBoxes() {
  const processes = new ProcessBoxes()
  return { processes, ...(await answeringBoxes(processes.run)) }
}
