package life.harbour.portal;

import java.io.IOException;
import java.util.Map;

/** The page on which a family reports a death. */
public class ClaimController {
    private final ClaimService service;
    private final JsonText json = new JsonText();

    public ClaimController(ClaimService service) {
        this.service = service;
    }

    public void handle(Request request, Response response) throws IOException {
        Map<String, String> form = json.read(request.body());
        if (form == null) {
            response.send(400, json.write("error", "unreadable"));
            return;
        }
        response.send(201, json.write("claim", service.report(form)));
    }

    void setHeaders(Response response) {
        response.header("Cache-Control", "no-store");
        response.header("Content-Type", "application/json");
    }
}
