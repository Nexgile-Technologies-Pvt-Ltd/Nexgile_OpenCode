package com.nexgile.runtime;

import java.io.IOException;
import java.time.Duration;
import java.util.*;
import java.util.stream.Collectors;

/** Something that an agent was asked, as it was when it was read last. {@code answer}, {@code approve}, {@code refuse} and {@code await} give it as it is then. */
public final class Task {
    private static final Set<String> SETTLED = Set.of("input-required", "completed", "failed", "canceled", "rejected");
    private final Agent agent;
    private final String id;
    private final String contextId;
    private final String state;
    private final List<Map<String, Object>> said;
    private final Map<String, Object> data = new LinkedHashMap<>();

    /** A file that a task has brought out: {@code agent.fetchFile(file)}. */
    public record File(String name, String type, String url) {}

    Task(Agent agent, Map<String, Object> raw) {
        this.agent = agent;
        id = (String) raw.get("id");
        contextId = (String) raw.get("contextId");
        var status = Json.object(raw.get("status"));
        state = stateIn(status);
        var made = all(raw.get("artifacts")).stream().flatMap(one -> all(one.get("parts")).stream()).toList();
        said = made.isEmpty() ? all(Json.object(status.get("message")).get("parts")) : made;
        for (var part : said) data.putAll(Json.object(part.get("data")));
    }

    static String stateIn(Map<String, Object> status) { return String.valueOf(status.get("state")).replace("TASK_STATE_", "").toLowerCase(Locale.ROOT).replace('_', '-'); }

    private static List<Map<String, Object>> all(Object list) { return list instanceof List<?> some ? some.stream().map(Json::object).toList() : List.of(); }

    public String id() { return id; }
    public String contextId() { return contextId; }
    /** {@code submitted}, {@code working}, {@code input-required}, {@code completed}, {@code failed} or {@code canceled}. */
    public String state() { return state; }
    boolean isSettled() { return isSettled(state); }
    static boolean isSettled(String state) { return SETTLED.contains(state); }
    /** What it answers, asks, or says about its end. */
    public String text() { return said.stream().map(part -> (String) part.get("text")).filter(Objects::nonNull).collect(Collectors.joining("\n\n")); }
    public Map<String, Object> data() { return data; }
    /** What the person is asked: {@code title}, and the fields as {@code form}. Null: nothing. */
    public Map<String, Object> question() { return state.equals("input-required") && data.containsKey("question") ? data : null; }
    /** What waits for a yes: {@code title}, {@code action}, {@code amount}, {@code input}. Null: nothing. */
    public Map<String, Object> approval() { return state.equals("input-required") && data.containsKey("approval") ? data : null; }
    public List<File> files() { return said.stream().filter(part -> part.get("url") != null).map(part -> new File((String) part.getOrDefault("filename", "file"), (String) part.get("mediaType"), (String) part.get("url"))).toList(); }

    /** Answers the question with its fields. */
    public Task answer(Map<String, ?> data) { return agent.send(data, new Agent.Send(), this); }

    public Task approve() { return decide(Map.of("answer", "yes")); }

    public Task refuse(String reason) { return decide(Map.of("answer", "no", "reason", reason)); }

    private Task decide(Map<String, String> answer) {
        if (approval() == null) throw new IllegalStateException("Nothing waits for a yes here.");
        var all = new LinkedHashMap<String, Object>(answer);
        all.put("approval", data.get("approval"));
        return agent.send(all, new Agent.Send(), this);
    }

    public Task cancel() { return new Task(agent, Json.object(agent.ask("POST", "/tasks/" + Line.escaped(id) + ":cancel", Map.of(), new Line.Time((Duration) null)))); }

    /** The task when it is over, or asks the person something. */
    public Task await(Duration limit) { return await(new Line.Time(limit)); }

    Task await(Line.Time time) {
        var way = "/tasks/" + Line.escaped(id);
        while (true) {
            var now = new Task(agent, Json.object(agent.ask("GET", way, null, time)));
            if (now.isSettled()) return now;
            try (var line = agent.area().line.open("POST", agent.path(way + ":subscribe"), new Line.Asked(Map.of(), Map.of(), Agent.headers("text/event-stream")), time, answer -> answer)) {
                var lines = line.lines();
                for (String event; (event = Line.Answer.nextData(lines, line)) != null; ) {
                    // it begins with the task as it is now, and that can be another one than what we know
                    if (!now.state.equals(stateIn(Json.object(Json.object(Json.object(Json.read(event)).get("task")).get("status"))))) break;
                }
            } catch (IOException error) {
                // the line broke, so it is looked at again
            } catch (NexgileException.Refused error) {
                // it was over before the line was there
                if (error.status() != 400 && error.status() != 409) throw error;
            }
            time.sleep(Duration.ofMillis(200));
        }
    }

    @Override public String toString() { return "Task[" + id + ", " + state + "]"; }
}
