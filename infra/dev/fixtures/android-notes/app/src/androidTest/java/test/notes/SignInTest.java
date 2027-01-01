package test.notes;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

import android.widget.EditText;
import android.widget.TextView;
import androidx.test.ext.junit.rules.ActivityScenarioRule;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class SignInTest {
    @Rule
    public final ActivityScenarioRule<MainActivity> app = new ActivityScenarioRule<>(MainActivity.class);

    private void signIn(String email, String password) {
        app.getScenario().onActivity(activity -> {
            ((EditText) activity.findViewById(R.id.email)).setText(email);
            ((EditText) activity.findViewById(R.id.password)).setText(password);
            activity.findViewById(R.id.sign_in).performClick();
        });
    }

    @Test
    public void theRightPasswordOpensTheNotes() {
        signIn("mia@notes.test", "notes-2026");
        app.getScenario().onActivity(activity -> assertNotNull(activity.findViewById(R.id.notes)));
    }

    @Test
    public void aWrongPasswordIsSaid() {
        signIn("mia@notes.test", "something else");
        app.getScenario().onActivity(activity ->
            assertEquals(activity.getString(R.string.wrong), ((TextView) activity.findViewById(R.id.message)).getText().toString()));
    }
}
