// Written by `bun run catalogue` in packages/agent-connectors from the files in apps. Change those.
import type { ShownExamples } from '../example.ts'

export default JSON.parse("{\"actions\":{\"send-message\":{\"input\":{\"chat\":\"5500112233\",\"text\":\"Your delivery comes at 10:00.\\n<b>*Please*</b> open the gate: https://acme.test/gate\"},\"sent\":{\"method\":\"POST\",\"path\":\"/sendMessage\",\"body\":{\"chat_id\":\"5500112233\",\"text\":\"Your delivery comes at 10:00.\\n<b>*Please*</b> open the gate: https://acme.test/gate\",\"link_preview_options\":{\"is_disabled\":true}}},\"output\":{\"message\":\"4711\",\"chat\":\"5500112233\",\"at\":\"2027-03-30T10:00:00Z\"}}},\"starts\":{}}") as ShownExamples
