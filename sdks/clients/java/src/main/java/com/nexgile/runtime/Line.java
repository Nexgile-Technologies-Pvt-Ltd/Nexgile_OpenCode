package com.nexgile.runtime;

import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.security.cert.CertificateFactory;
import java.time.*;
import java.time.format.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;
import javax.net.ssl.*;

/** The line to the Runtime: one request, tried again as long as that is right, through a proxy and with certificates of the company. */
final class Line {
    /** Nobody has done anything with a request that was answered with one of these, or it can be sent again. */
    private static final Set<Integer> AGAIN = Set.of(429, 502, 503, 504);
    /** When nothing came for so long, the line is dead. The Runtime says every 15 seconds that it is there. */
    private static final Duration SILENCE = Duration.ofSeconds(60);
    private static final ScheduledExecutorService WATCH = Executors.newSingleThreadScheduledExecutor(work -> {
        var thread = new Thread(work, "nexgile-watch");
        thread.setDaemon(true);
        return thread;
    });

    /** How long the caller wants to wait. */
    record Time(Instant end) {
        Time(Duration limit) { this(limit == null ? Instant.now().plus(Duration.ofDays(36_500)) : Instant.now().plus(limit)); }

        Duration left() { return Duration.between(Instant.now(), end); }

        void sleep(Duration time) {
            if (time.compareTo(left()) >= 0) throw new NexgileException.TookTooLong();
            try {
                Thread.sleep(time.toMillis());
            } catch (InterruptedException error) {
                throw new NexgileException.Stopped();
            }
        }
    }

    /** What is asked. {@code body} is bytes, or something that is written as JSON. */
    record Asked(Map<String, ?> query, Object body, Map<String, String> headers) {}

    /** An answer whose body is not read yet. It is cut when nothing comes for a minute, or when the time of the caller is over. */
    static final class Answer implements AutoCloseable {
        private final HttpResponse<InputStream> response;
        private final ScheduledFuture<?> watch;
        private volatile Instant heard = Instant.now();

        Answer(HttpResponse<InputStream> response, Time time) {
            this.response = response;
            watch = WATCH.scheduleWithFixedDelay(() -> {
                if (time.left().isNegative() || heard.plus(SILENCE).isBefore(Instant.now())) cut();
            }, 100, 100, TimeUnit.MILLISECONDS);
        }

        void alive() { heard = Instant.now(); }

        private void cut() {
            try {
                response.body().close();
            } catch (IOException error) {
                // it was closed already
            }
        }

        int status() { return response.statusCode(); }
        String header(String name) { return response.headers().firstValue(name).orElse(""); }
        BufferedReader lines() { return new BufferedReader(new InputStreamReader(response.body(), StandardCharsets.UTF_8)); }
        /** The data of the next event of an open line, and only when all of it is there: a line can break in the middle of one. Null: the line has ended. */
        static String nextData(BufferedReader lines, Answer answer) throws IOException {
            var data = new StringJoiner("\n");
            for (String text; (text = lines.readLine()) != null; answer.alive()) {
                if (text.startsWith("data:")) data.add(text.substring(5));
                else if (text.isEmpty() && data.length() > 0) return data.toString();
            }
            return null;
        }
        byte[] bytes() throws IOException {
            var all = new ByteArrayOutputStream();
            for (byte[] piece; (piece = response.body().readNBytes(8_192)).length > 0; alive()) all.write(piece);
            return all.toByteArray();
        }
        Object json() throws IOException { return status() == 204 ? null : Json.read(new String(bytes(), StandardCharsets.UTF_8)); }

        @Override public void close() { watch.cancel(false); cut(); }
    }

    interface Work<T> { T of(Answer answer) throws IOException; }

    final String address;
    private final NexgileRuntime.Builder given;
    private final HttpClient http;

    Line(NexgileRuntime.Builder given) {
        if (given.address == null || given.address.isEmpty()) throw new IllegalArgumentException("Where is the Runtime? Give its address, or put it into the variable NEXGILE_RUNTIME.");
        var uri = URI.create(given.address);
        if (!Set.of("http", "https").contains(String.valueOf(uri.getScheme())) || uri.getHost() == null || uri.getUserInfo() != null) throw new IllegalArgumentException("The address of the Runtime begins with https:// and has no name and password in it.");
        address = given.address.replaceAll("/+$", "");
        this.given = given;
        var building = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(20));
        if (given.certificates != null) building.sslContext(trusting(given.certificates));
        if (given.proxy != null) {
            var way = URI.create(given.proxy.contains("://") ? given.proxy : "http://" + given.proxy);
            building.proxy(ProxySelector.of(new InetSocketAddress(way.getHost(), way.getPort() < 0 ? 80 : way.getPort())));
            if (way.getUserInfo() != null) given.header("Proxy-Authorization", "Basic " + Base64.getEncoder().encodeToString(way.getUserInfo().getBytes(StandardCharsets.UTF_8)));
            // Java shows no proxy a password for https unless this is empty. It reads it once, before its first request
            if (way.getUserInfo() != null && System.getProperty("jdk.http.auth.tunneling.disabledSchemes") == null) System.setProperty("jdk.http.auth.tunneling.disabledSchemes", "");
        }
        http = building.build();
    }

    /** The authorities of the machine, and those of the file. */
    private static SSLContext trusting(Path file) {
        try (var in = Files.newInputStream(file)) {
            var store = KeyStore.getInstance(KeyStore.getDefaultType());
            store.load(null, null);
            var all = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            all.init((KeyStore) null);
            for (var manager : all.getTrustManagers()) for (var known : ((X509TrustManager) manager).getAcceptedIssuers()) store.setCertificateEntry("known-" + store.size(), known);
            for (var own : CertificateFactory.getInstance("X.509").generateCertificates(in)) store.setCertificateEntry("own-" + store.size(), own);
            all.init(store);
            var context = SSLContext.getInstance("TLS");
            context.init(null, all.getTrustManagers(), null);
            return context;
        } catch (IOException | GeneralSecurityException error) {
            throw new IllegalArgumentException("The certificates in " + file + " cannot be read: " + error.getMessage());
        }
    }

    private HttpRequest request(String method, String path, byte[] body, Map<String, String> more, Time time) {
        var asked = HttpRequest.newBuilder(URI.create(address + path)).timeout(time.left().compareTo(SILENCE) > 0 ? SILENCE : time.left().plusMillis(1)).method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(body));
        given.headers.forEach(asked::setHeader);
        more.forEach(asked::setHeader);
        var key = given.accessKey.get();
        // Java would put the whole header into its error
        if (key != null && !key.strip().matches("[\\x21-\\x7e]+")) throw new IllegalArgumentException("The access key is empty, or holds a sign that no key has.");
        return (key == null ? asked : asked.setHeader("Authorization", "Bearer " + key.strip())).build();
    }

    static String escaped(Object value) { return URLEncoder.encode(value.toString(), StandardCharsets.UTF_8).replace("+", "%20"); }

    /** What {@code work} makes of the answer to a request, when that is a yes. A line that breaks, also in {@code work}, is tried again. Whoever wants the answer itself closes it. */
    <T> T open(String method, String path, Asked asked, Time time, Work<T> work) {
        var query = asked.query().entrySet().stream().filter(one -> one.getValue() != null).map(one -> escaped(one.getKey()) + "=" + escaped(Boolean.TRUE.equals(one.getValue()) ? "yes" : one.getValue())).collect(Collectors.joining("&"));
        var way = query.isEmpty() ? path : path + "?" + query;
        var isBytes = asked.body() instanceof byte[];
        var body = isBytes || asked.body() == null ? (byte[]) asked.body() : Json.write(asked.body()).getBytes(StandardCharsets.UTF_8);
        var more = new TreeMap<String, String>(String.CASE_INSENSITIVE_ORDER);
        more.put("Accept", "application/json");
        if (body != null) more.put("Content-Type", isBytes ? "application/octet-stream" : "application/json");
        more.putAll(asked.headers());
        // a second one could do something twice: it goes again only when nobody has taken the first
        var isOnce = method.equals("POST") && !more.containsKey("Idempotency-Key");
        // the Runtime may have done it, and nobody has heard
        var mayBeDone = false;
        var patient = new Time(given.patience);
        for (int tries = 0, begun = 0; ; tries++) {
            var pause = Duration.ofMillis((long) (Math.min(16_000, 500L << Math.min(tries, 6)) * ThreadLocalRandom.current().nextDouble(0.75, 1.25)));
            time.sleep(Duration.ZERO);
            NexgileException.Refused refused;
            try {
                var came = http.send(request(method, way, body, more, time), HttpResponse.BodyHandlers.ofInputStream());
                if (came.statusCode() == 407) throw new IOException("the proxy has answered 407");
                var answer = new Answer(came, time);
                T made = null;
                try {
                    if (answer.status() < 300) return made = work.of(answer);
                    refused = refusal(answer);
                } finally {
                    if (made != answer) answer.close();
                    // a long answer that breaks may be asked for again, but not for ever
                    if (answer.status() < 300 && ++begun < 8) patient = new Time(given.patience);
                }
            } catch (InterruptedException error) {
                throw new NexgileException.Stopped();
            } catch (IOException error) {
                time.sleep(Duration.ZERO);
                var why = String.valueOf(error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage());
                if (error instanceof SSLException && why.contains("PKIX")) throw new NexgileException.NotReached("The certificate of " + address + " is not one that is trusted here. Name the authority of your company with certificates().");
                mayBeDone |= !(error instanceof ConnectException);
                if (isOnce && mayBeDone || pause.compareTo(patient.left()) >= 0 || why.contains("407")) throw new NexgileException.NotReached(address + " did not answer: " + why);
                time.sleep(pause);
                continue;
            }
            // what is not there any more after such a try is what this one wanted
            if (method.equals("DELETE") && mayBeDone && refused.status() == 404) return null;
            mayBeDone |= refused.status() == 502 || refused.status() == 504;
            // a budget that is used up says when it is there again, and that can be next month
            var wait = refused.retryAfter() == null ? pause : refused.retryAfter().plusMillis(50);
            if (!AGAIN.contains(refused.status()) || isOnce && refused.status() != 429 || wait.compareTo(patient.left()) >= 0 || wait.compareTo(time.left()) >= 0) throw refused;
            time.sleep(wait);
        }
    }

    private static NexgileException.Refused refusal(Answer answer) throws IOException {
        if (answer.status() < 400) return new NexgileException.Refused(answer.status(), Map.of("code", "moved", "message", "This is not the address of the Runtime: it leads on to " + answer.header("location") + ". Nobody follows that with a key."), null);
        Map<String, Object> error = Map.of();
        try {
            error = Json.object(Json.object(answer.json()).get("error"));
        } catch (NexgileException noJson) {
            // a proxy or a load balancer has answered
        }
        return new NexgileException.Refused(answer.status(), error, retryAfter(answer.header("retry-after")));
    }

    /** {@code Retry-After} in seconds, or a day and a time. */
    private static Duration retryAfter(String said) {
        if (said.matches("\\d{1,12}")) return Duration.ofSeconds(Long.parseLong(said));
        try {
            var wait = Duration.between(Instant.now(), ZonedDateTime.parse(said, DateTimeFormatter.RFC_1123_DATE_TIME));
            return wait.isNegative() ? Duration.ZERO : wait;
        } catch (DateTimeParseException error) {
            return null;
        }
    }
}
