import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import made.ApiClient;
import made.ApiException;
import made.api.FilesApi;
import made.api.FilesApi.APIFilesBeginRequest;
import made.api.FilesApi.APIFilesContentRequest;
import made.api.RunsApi;
import made.api.RunsApi.APIRunsGetRequest;
import made.api.RunsApi.APIRunsListRequest;
import made.api.RunsApi.APIRunsStartRequest;
import made.model.RunsGet200Response;
import made.model.RunsList200Response;
import made.model.RunsStartRequest;

/** With the program that {@code openapi-generator -g java} makes of the description. */
public class Main {
    public static void main(String[] args) throws Exception {
        ApiClient client = new ApiClient();
        client.updateBaseUri(System.getenv("NEXGILE_ADDRESS"));
        client.setRequestInterceptor(request -> request.header("Authorization", "Bearer " + System.getenv("NEXGILE_ACCESS_KEY")));
        RunsApi runs = new RunsApi(client);
        FilesApi files = new FilesApi(client);

        RunsStartRequest what = new RunsStartRequest().putInputItem("order", System.getenv("ORDER"))._package("client-tests");
        String begun = runs.runsStart(APIRunsStartRequest.newBuilder().area("finance").workflow("asks").runsStartRequest(what).build()).getRunId();
        System.out.println("begun " + begun);
        RunsGet200Response run = runs.runsGet(APIRunsGetRequest.newBuilder().area("finance").run(begun).build());
        while (!"done".equals(run.getState())) {
            Thread.sleep(200);
            run = runs.runsGet(APIRunsGetRequest.newBuilder().area("finance").run(begun).build());
        }

        List<String> listed = new ArrayList<>();
        String after = null;
        do {
            RunsList200Response page = runs.runsList(APIRunsListRequest.newBuilder().area("finance").limit(2).before(after).build());
            page.getRuns().forEach(one -> listed.add(one.getId()));
            after = page.getNext();
        } while (after != null);

        byte[] sent = new byte[102_400];
        for (int at = 0; at < sent.length; at++) sent[at] = (byte) (at % 256);
        Path path = Files.write(Files.createTempFile("made", ".bin"), sent);
        var file = files.filesBegin(APIFilesBeginRequest.newBuilder().area("finance").name("Größe 1.bin").body(path.toFile()).build());
        byte[] taken = Files.readAllBytes(files.filesContent(APIFilesContentRequest.newBuilder().area("finance")._file(file.getId()).build()).toPath());

        ObjectMapper json = new ObjectMapper();
        String refused = null;
        try {
            runs.runsGet(APIRunsGetRequest.newBuilder().area("finance").run("00000000-0000-4000-8000-000000000000").build());
        } catch (ApiException error) {
            refused = json.readTree(error.getResponseBody()).at("/error/code").asText();
        }

        byte[] said = json.writeValueAsBytes(Map.of("state", run.getState(), "listed", listed, "file", file.getName(), "same", Arrays.equals(taken, sent), "refused", refused));
        System.out.println(new String(said, StandardCharsets.UTF_8));
    }
}
