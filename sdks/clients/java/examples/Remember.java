import com.nexgile.runtime.Memory;
import com.nexgile.runtime.NexgileRuntime;
import com.nexgile.runtime.Remembered;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

/** What a CRM knows, for the next case of every agent of the area. Sent again it changes nothing (docs/agents/memory.md). */
public class Remember {
    static final List<Remembered> CRM = List.of(
        Remembered.about("customer", "cus-1001").kind("contact").text("Kim Example is the one to call").key("crm-8818").source("CRM"),
        Remembered.about("customer", "cus-1002").kind("agreement").text("Deliveries go to the back door").key("crm-9001").source("CRM").at(OffsetDateTime.parse("2026-11-02T00:00:00Z")));

    public static void main(String[] words) {
        var finance = new NexgileRuntime().area("finance");
        var sent = finance.memory().put(Remembered.about("customer", "cus-1001").kind("agreement").text("30 days to pay").key("crm-8817").source("CRM"));
        System.out.println(sent.is());

        // all that has changed since yesterday, also thousands
        for (var one : finance.memory().putAll(CRM)) System.out.println(one.key() + " " + one.is() + " " + (one.message() == null ? "" : one.message()));

        // what is remembered about a customer
        finance.memory().entries(Map.of("customer", "cus-1001"), Map.of()).forEach(entry -> System.out.println(entry.text() + " from " + entry.source()));

        // a correction
        var found = finance.memory().find("how many days to pay", Map.of("customer", "cus-1001")).entries().get(0);
        finance.memory().change(found.id(), found.version(), Memory.Change.text("14 days to pay"));
    }
}
