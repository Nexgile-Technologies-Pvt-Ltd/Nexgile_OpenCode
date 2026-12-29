import com.nexgile.runtime.NexgileRuntime;
import java.util.Map;

/** A letter goes in, and what was done about it comes out (docs/agents/program-libraries.md says how to try it). */
public class Refund {
    static final Map<String, String> LETTER = Map.of("letterId", "letter-104", "customerId", "cus-1001", "letter", "The chairs of the invoice inv-1001 came broken. Please pay me my money back.");

    public static void main(String[] words) {
        var finance = new NexgileRuntime().area("finance");
        var run = finance.start("refund", LETTER, "letter-104");
        run.events().forEach(event -> System.out.println(event.name()));
        System.out.println(run.result().output());
    }
}
