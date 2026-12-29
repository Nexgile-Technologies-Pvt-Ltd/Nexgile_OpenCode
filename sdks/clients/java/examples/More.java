import com.nexgile.runtime.Area;
import com.nexgile.runtime.NexgileException;
import com.nexgile.runtime.NexgileRuntime;
import com.nexgile.runtime.Webhook;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.function.Function;

/** What a program needs besides the first six lines: a no of the Runtime, files, the ends of all its runs, and a call of the Runtime. */
public class More {
    static final Area finance = new NexgileRuntime().area("finance");

    // what went wrong
    static Object refund(Map<String, String> letter) {
        try {
            return finance.start("refund", letter, letter.get("letterId")).result(Duration.ofMinutes(10)).output();
        } catch (NexgileException.Refused no) {
            System.out.println(no.reason() + " " + no.fields());
        } catch (NexgileException.RunFailed run) {
            System.out.println(run.runId() + " " + run.state() + " " + run.code());
        } catch (NexgileException.TookTooLong late) {
            System.out.println("It goes on. Ask again later, with the same key.");
        }
        return null;
    }

    // a call of the Runtime, in the web server of your choice
    static int onCall(byte[] body, Function<String, String> header, String secret) {
        try {
            var said = Webhook.check(body, header, secret);
            System.out.println(said.get("type") + " " + said.get("data"));
            return 204;
        } catch (NexgileException.WrongSignature wrong) {
            return 401;
        }
    }

    public static void main(String[] words) throws Exception {
        System.out.println(refund(Map.of("letterId", "letter-105")));

        // a file
        var file = Files.writeString(Files.createTempDirectory("more").resolve("photo.txt"), "a picture of a broken chair");
        var photo = finance.sendFile(file);
        System.out.println(photo.id() + " " + photo.info().state());
        System.out.println(finance.fetchFile(photo.id()).length + " bytes");

        // the ends of all runs that this key has started. A real program has no limit here, and keeps the last id
        var what = new Area.Follow(java.util.List.of("run.done", "run.failed"), null, null, null, false, Duration.ofSeconds(1));
        try (var events = finance.follow(what)) {
            events.forEach(event -> System.out.println(event.runId() + " " + event.name() + " " + event.id()));
        } catch (NexgileException.TookTooLong quiet) {
            System.out.println("Nothing more for a second");
        }

        var headers = Map.of("webhook-id", "call_1", "webhook-timestamp", String.valueOf(Instant.now().getEpochSecond()), "webhook-signature", "v1,bm90IG91cnM=");
        System.out.println(onCall("{\"type\":\"run.done\"}".getBytes(StandardCharsets.UTF_8), headers::get, "made up for this example alone"));
    }
}
