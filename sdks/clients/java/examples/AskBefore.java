import com.nexgile.runtime.NexgileRuntime;
import java.util.List;
import java.util.Map;

/** A program with a model of its own asks before and after: a prompt, a tool call, the answer of the tool and the reply of the model (docs/agents/checks-for-programs.md). */
public class AskBefore {
    public static void main(String[] words) {
        var guard = new NexgileRuntime().area("finance").guard("shop");
        var asked = guard.prompt(
            "My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?",
            Map.of("talk", "chat-7"));
        System.out.println(asked.result() + " " + asked.text());

        var call = guard.toolCall("pay",
            Map.of("amount", 4800, "to", "AT61 1904 3002 3457 3201"),
            false, Map.of("talk", "chat-7"));
        System.out.println(call.result() + " " + call.ask());

        var found = guard.toolAnswer("find_payment",
            Map.of("to", "Kim Schneider", "state", "sent"),
            true, Map.of("talk", "chat-7"));
        System.out.println(found.result() + " " + found.tool());

        var reply = guard.reply(
            "Dear [person 1], your money is on its way.",
            Map.of("talk", "chat-7"));
        System.out.println(reply.result() + " " + reply.text());

        // all of it for one question
        if (List.of("go_on", "changed").contains(asked.result())) {
            System.out.println(guard.reply(myModel(asked.text()), Map.of("talk", "chat-7")).text());
        } else {
            System.out.println(asked.says() != null ? asked.says() : asked.ask().question());
        }
    }

    /** The model of the program would stand here. */
    static String myModel(String text) { return "You wrote: " + text; }
}
