package test.acme.erp;

import com.google.protobuf.Struct;
import com.google.protobuf.Value;
import com.nexgile.runtime.v1.AnswerRequest;
import com.nexgile.runtime.v1.DecisionsGrpc;
import com.nexgile.runtime.v1.Event;
import com.nexgile.runtime.v1.FollowRequest;
import com.nexgile.runtime.v1.GetQuestionRequest;
import com.nexgile.runtime.v1.RunsGrpc;
import com.nexgile.runtime.v1.StartRequest;
import com.nexgile.runtime.v1.WaitRequest;
import io.grpc.Context;
import io.grpc.Grpc;
import io.grpc.ManagedChannel;
import io.grpc.Metadata;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.TlsChannelCredentials;
import io.grpc.stub.MetadataUtils;
import java.io.File;
import java.util.Iterator;
import java.util.concurrent.TimeUnit;

/**
 * An ERP that has an order looked at by the Runtime, over gRPC. ../README.md says how to run it.
 *
 * <p>It starts a run, follows it, loses the line and goes on, and answers what the run asks, in the name of a person.
 */
public final class Erp {
  private static final String AREA = System.getenv().getOrDefault("NEXGILE_AREA", "finance");
  private static final String WORKFLOW = System.getenv().getOrDefault("NEXGILE_WORKFLOW", "asks");
  private static final Metadata.Key<String> CODE = Metadata.Key.of("nexgile-code", Metadata.ASCII_STRING_MARSHALLER);

  private static io.grpc.ClientInterceptor as(String token) {
    Metadata headers = new Metadata();
    headers.put(Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER), "Bearer " + token);
    return MetadataUtils.newAttachHeadersInterceptor(headers);
  }

  private static Struct struct(String name, String text) {
    return Struct.newBuilder().putFields(name, Value.newBuilder().setStringValue(text).build()).build();
  }

  public static void main(String[] args) throws Exception {
    String order = args[0];
    var encrypted = TlsChannelCredentials.newBuilder().trustManager(new File(System.getenv("NEXGILE_CA"))).build();
    ManagedChannel line = Grpc.newChannelBuilder(System.getenv("NEXGILE_GRPC"), encrypted).build();
    try {
      var runs = RunsGrpc.newBlockingStub(line).withInterceptors(as(System.getenv("NEXGILE_KEY")));
      var decisions = DecisionsGrpc.newBlockingStub(line).withInterceptors(as(System.getenv("NEXGILE_PERSON")));

      // the answer can get lost on the way: with the same key, the same is started once
      var input = struct("order", order);
      var start = StartRequest.newBuilder().setArea(AREA).setWorkflow(WORKFLOW).setKey("order-" + order).setInput(input).build();
      var started = runs.withDeadlineAfter(30, TimeUnit.SECONDS).start(start);
      var again = runs.withDeadlineAfter(30, TimeUnit.SECONDS).start(start);
      System.out.println("started " + started.getIsNew() + " " + again.getIsNew() + " " + started.getRunId().equals(again.getRunId()));

      long last = 0;
      for (boolean isOver = false; !isOver; ) {
        // a call that is not read to its end is canceled with its context
        try (var stop = Context.current().withCancellation()) {
          var follow = FollowRequest.newBuilder().setArea(AREA).setRun(started.getRunId()).setAfter(last).build();
          Iterator<Event> events = stop.call(() -> runs.withDeadlineAfter(10, TimeUnit.MINUTES).follow(follow));
          // a line can break at any time, and behind the second event it does. Nothing of the run ends with it
          while (last != 2 || follow.getAfter() == 2) {
            if (!events.hasNext()) {
              isOver = true;
              break;
            }
            Event event = events.next();
            System.out.println(event.getNumber() + " " + event.getType());
            if (event.getType().equals("run.waits") && event.getForWhat().equals("question")) {
              var question = decisions.withDeadlineAfter(30, TimeUnit.SECONDS).getQuestion(GetQuestionRequest.newBuilder().setArea(AREA).setQuestion(event.getId()).build());
              System.out.println("asks " + question.getText());
              var answer = AnswerRequest.newBuilder().setArea(AREA).setQuestion(event.getId()).setAnswer(struct("note", "It is broken.")).build();
              decisions.withDeadlineAfter(30, TimeUnit.SECONDS).answer(answer);
            }
            // only now: what was not done yet comes again
            last = event.getNumber();
          }
        } catch (StatusRuntimeException error) {
          var code = error.getStatus().getCode();
          if (code != Status.Code.CANCELLED && code != Status.Code.UNAVAILABLE) throw error;
          Thread.sleep(1000);
        }
        if (!isOver) System.out.println("goes on behind " + last);
      }

      var over = runs.withDeadlineAfter(60, TimeUnit.SECONDS).wait(WaitRequest.newBuilder().setArea(AREA).setRun(started.getRunId()).build());
      System.out.println("state " + over.getState());

      try {
        runs.withDeadlineAfter(30, TimeUnit.SECONDS).start(StartRequest.newBuilder().setArea(AREA).setWorkflow("nothing").setInput(Struct.getDefaultInstance()).build());
      } catch (StatusRuntimeException error) {
        // our code stands beside the status of gRPC, and the sentence is for a person
        System.out.println("refused " + error.getStatus().getCode() + " " + error.getTrailers().get(CODE) + " " + error.getStatus().getDescription());
      }
    } finally {
      line.shutdownNow();
    }
  }
}
