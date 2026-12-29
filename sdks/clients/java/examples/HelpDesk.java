import com.nexgile.runtime.NexgileRuntime;

/** A program talks with the help desk in the name of a person. NEXGILE_ACCESS_KEY is a token of the sign-in service for that person here. */
public class HelpDesk {
    public static void main(String[] words) {
        var desk = new NexgileRuntime().area("finance").agent("refunds").talk();
        System.out.println(desk.say("Is inv-1011 paid?").text());

        var said = desk.say("Then please refund it.");
        if (said.approval() != null) {
            System.out.println("It asks for a yes: " + said.approval().get("action") + " " + said.approval().get("amount"));
            said = said.refuse("Please send the parcel once more.");
        }
        System.out.println(said.text());
    }
}
