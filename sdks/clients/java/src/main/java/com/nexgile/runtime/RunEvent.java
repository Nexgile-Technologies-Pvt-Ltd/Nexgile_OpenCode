package com.nexgile.runtime;

import java.time.OffsetDateTime;
import java.util.Map;

/**
 * Something that happened in a run: {@code run.done}, {@code run.failed}, {@code run.waits}, {@code step.done}, … New names can come, so leave out what you do not know.
 *
 * @param id where to go on after it: {@code events(id)} of its run, or {@code after(id)} of a {@link Area.Follow}
 */
public record RunEvent(String name, String runId, long number, OffsetDateTime at, Map<String, Object> data, String id) {
    /** The name, for an area whose Runtime gives the plain record (docs/agents/programs.md). It adds what stands in front elsewhere. */
    static String named(Map<String, Object> data) {
        var said = Json.object(data.get("event"));
        var type = String.valueOf(said.get("type"));
        switch (type) {
            case "run.finished" -> {
                data.put("result", said.get("result"));
                if ("done".equals(said.get("result"))) return "run.done";
                data.put("code", Json.object(said.get("problem")).get("code"));
                return "run.failed";
            }
            case "approval.asked", "question.asked" -> {
                var what = type.replace(".asked", "");
                data.putAll(Map.of("for", what, "id", said.get(what + "Id")));
                data.put("until", said.get("deadline"));
                return "run.waits";
            }
            case "approval.decided" -> data.putAll(Map.of("id", said.get("approvalId"), "result", said.get("result")));
            default -> { if (said.containsKey("step")) data.put("step", said.get("step")); }
        }
        return type.equals("step.finished") ? "step." + said.get("result") : type;
    }
}
