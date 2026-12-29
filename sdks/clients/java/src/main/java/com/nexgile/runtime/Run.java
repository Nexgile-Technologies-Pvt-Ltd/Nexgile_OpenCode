package com.nexgile.runtime;

import java.time.Duration;
import java.util.*;
import java.util.stream.Stream;

/** A run that was started. Nothing is asked before a method is called. */
public final class Run {
    private final Area area;
    private final String id;
    private final Api.Started started;

    Run(Area area, String id, Api.Started started) {
        this.area = area;
        this.id = id;
        this.started = started;
    }

    /**
     * What a run has brought out.
     *
     * @param output a map, a list, a text, a number or null
     * @param values {@code shown}, or why there is no output: {@code hidden}, {@code other_person}, {@code conversation}, {@code deleted}, {@code too_large}
     */
    public record Result(String runId, Object output, String costUsd, String values) {
        /** A field of the output: {@code result.get("refundId")}. */
        public Object get(String name) { return Json.object(output).get(name); }
    }

    public String id() { return id; }

    /** False: this case, or this {@code key}, had its run before. */
    public boolean isNew() { return started != null && Boolean.TRUE.equals(started.isNew()); }

    /** What the start has answered, such as {@code waitsFor} when a budget lets it wait. Null for a run that was started before. */
    public Api.Started started() { return started; }

    public Api.RunInfo info() { return Api.RunInfo.of(area.call("runs.get", Map.of("run", id))); }

    public List<Api.RunFile> files() { return Api.RunFiles.of(area.call("runs.files", Map.of("run", id))).files(); }

    public Stream<RunEvent> events() { return events("0", null); }

    /** Each event once and in its order, also over a line that breaks, until the run is over. Close the stream when you leave it before. */
    public Stream<RunEvent> events(String after, Duration limit) { return new Lines(area.line, area.way("runs.events", Map.of("run", id)), id, after, new Line.Time(limit)).stream(); }

    public Result result() { return result(null); }

    /** Waits until the run is over and gives what it has brought out. {@link NexgileException.RunFailed} when there is nothing, {@link NexgileException.TookTooLong} after {@code limit}. */
    public Result result(Duration limit) {
        var time = new Line.Time(limit);
        var info = info();
        // the end of a run stands behind all that has happened until now. Of one that is over it is among the last
        var from = new TreeSet<>(List.of(Math.max(0, info.events() - (info.endedAt() == null ? 1 : 100)), 0L)).descendingSet();
        for (var after : from) {
            try (var events = events(String.valueOf(after), time.left())) {
                var end = events.map(RunEvent::data).filter(one -> "run.finished".equals(Json.object(one.get("event")).get("type"))).findFirst().orElse(null);
                if (end == null) continue;
                var said = Json.object(end.get("event"));
                if (!"done".equals(said.get("result"))) throw new NexgileException.RunFailed(id, String.valueOf(said.get("result")), Json.object(said.get("problem")));
                return new Result(id, said.get("output"), String.valueOf(said.get("costUsd")), String.valueOf(end.getOrDefault("values", "shown")));
            }
        }
        throw new NexgileException.RunFailed(id, info.state(), Map.of("code", "record_deleted"));
    }

    @Override public String toString() { return "Run[" + id + "]"; }
}
