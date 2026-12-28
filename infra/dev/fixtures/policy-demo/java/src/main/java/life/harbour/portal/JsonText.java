package life.harbour.portal;

import java.util.HashMap;
import java.util.Map;

/** The little JSON that the portal needs. */
public class JsonText {

    public String write(String name, String value) {
        return "{\"" + escape(name) + "\":\"" + escape(value) + "\"}";
    }

    public Map<String, String> read(String text) {
        if (text == null || !text.startsWith("{")) return null;
        Map<String, String> out = new HashMap<>();
        for (String pair : text.substring(1, text.length() - 1).split(",")) {
            String[] parts = pair.split(":", 2);
            if (parts.length == 2) out.put(strip(parts[0]), strip(parts[1]));
        }
        return out;
    }

    private static String escape(String text) {
        return text.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n");
    }

    private static String strip(String text) {
        return text.trim().replaceAll("^\"|\"$", "");
    }
}
