import com.nexgile.runtime.NexgileException;
import com.nexgile.runtime.NexgileRuntime;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Map;

/** A program of a customer that asks for refunds all day, with the library of Maven Central. What it prints is the same in every language (../customers.ts). */
public class Customer {
    public static void main(String[] words) throws InterruptedException {
        var finance = new NexgileRuntime().area("finance");
        var stop = Path.of(System.getenv("CUSTOMER_STOP"));
        for (int number = 1; !Files.exists(stop); number++) {
            var invoice = "inv-" + System.getenv("CUSTOMER_NAME") + "-" + number;
            for (int left = 60; left > 0; left--) {
                try {
                    var run = finance.start("refund", Map.of("invoiceId", invoice, "letter", "The lamp of " + invoice + " came broken."), invoice);
                    System.out.println("taken " + invoice);
                    var names = new ArrayList<String>();
                    run.events().forEach(event -> names.add(event.name()));
                    var output = (Map<?, ?>) run.result().output();
                    System.out.println("paid " + invoice + " " + output.get("refundId") + " " + names.get(names.size() - 1));
                    break;
                } catch (NexgileException error) {
                    System.out.println(("again " + invoice + " " + error.getClass().getSimpleName() + ": " + error.getMessage()).replace("\n", " "));
                    Thread.sleep(1_000);
                }
            }
            Thread.sleep(Long.parseLong(System.getenv("CUSTOMER_EVERY_MS")));
        }
    }
}
