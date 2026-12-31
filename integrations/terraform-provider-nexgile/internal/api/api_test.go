package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const org = "01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10"

// platform answers with one of these after the other, and the last one for good.
type step struct {
	status int
	body   string
	header map[string]string
}

func platform(t *testing.T, steps ...step) (*Client, *[]string, *[]time.Duration) {
	t.Helper()
	asked, waits := []string{}, []time.Duration{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		asked = append(asked, strings.TrimSpace(r.Method+" "+r.URL.RequestURI()+" "+r.Header.Get("If-Match")+" "+string(body)))
		if r.Header.Get("Authorization") != "Bearer a-token" {
			t.Errorf("the token is %q", r.Header.Get("Authorization"))
		}
		s := steps[min(len(asked), len(steps))-1]
		for name, is := range s.header {
			w.Header().Set(name, is)
		}
		w.WriteHeader(s.status)
		_, _ = io.WriteString(w, s.body)
	}))
	t.Cleanup(server.Close)
	c, err := New(server.URL, org, "a-token", "test")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Unix(1_800_000_000, 0)
	c.Now = func() time.Time { return now }
	c.Sleep = func(ctx context.Context, d time.Duration) error {
		waits = append(waits, d)
		now = now.Add(d)
		return ctx.Err()
	}
	return c, &asked, &waits
}

const item = `{"kind":"groups","id":"g1","value":{"name":"A"},"about":{},"etag":"\"1\"","managedByCode":null}`

func TestNewRefusesWhatWouldGiveTheTokenAway(t *testing.T) {
	for _, address := range []string{"", "app.example.com", "ftp://app.example.com", "http://app.example.com", "https://a:b@app.example.com", "https://app.example.com/?x=1", "https://app.example.com/#x", "http://localhost.example.com", "http://127.0.0.1.example.com"} {
		if _, err := New(address, org, "a-token", ""); err == nil {
			t.Errorf("%q was taken", address)
		}
	}
	for _, address := range []string{"https://app.example.com", "https://app.example.com/", " https://app.example.com/nexgile/ ", "http://localhost:5180", "http://127.0.0.1:4100", "http://[::1]:4100"} {
		if _, err := New(address, org, "a-token", ""); err != nil {
			t.Errorf("%q: %v", address, err)
		}
	}
	for _, missing := range [][2]string{{"", "a-token"}, {org, " "}} {
		if _, err := New("https://app.example.com", missing[0], missing[1], ""); err == nil {
			t.Errorf("%v was taken", missing)
		}
	}
}

func TestTheTokenIsNotCarriedElsewhere(t *testing.T) {
	var asked atomic.Int32
	elsewhere := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { asked.Add(1) }))
	defer elsewhere.Close()
	c, _, _ := platform(t, step{http.StatusFound, "", map[string]string{"Location": elsewhere.URL}})
	if _, err := c.Get(context.Background(), "groups", "g1"); err == nil {
		t.Fatal("an answer that leads elsewhere was taken")
	}
	if asked.Load() != 0 {
		t.Fatal("the other address was asked")
	}
}

func TestTooEarlyWaitsAsLongAsItTakes(t *testing.T) {
	steps := []step{}
	for range 40 {
		steps = append(steps, step{429, `{"error":{"code":"rate_limited","message":"Too many requests."}}`, map[string]string{"Retry-After": "30"}})
	}
	c, asked, waits := platform(t, append(steps, step{200, item, nil})...)
	is, err := c.Get(context.Background(), "groups", "g1")
	if err != nil || is.ID != "g1" || len(*asked) != 41 {
		t.Fatal(is, err, len(*asked))
	}
	for _, d := range *waits {
		if d < 30*time.Second || d > 31*time.Second {
			t.Fatalf("it waited %s and not 30 seconds", d)
		}
	}
}

func TestAwayIsWaitedForSomeMinutes(t *testing.T) {
	c, asked, waits := platform(t, step{503, "away", nil})
	_, err := c.Get(context.Background(), "groups", "g1")
	if !Is(err, 503) {
		t.Fatal(err)
	}
	total := time.Duration(0)
	for _, d := range *waits {
		total += d
	}
	if len(*asked) < 5 || total > patience || total < patience/2 {
		t.Fatalf("%d times in %s", len(*asked), total)
	}
	c, asked, _ = platform(t, step{502, "", nil}, step{500, "", nil}, step{200, item, nil})
	if _, err := c.Get(context.Background(), "groups", "g1"); err != nil || len(*asked) != 3 {
		t.Fatal(err, len(*asked))
	}
}

func TestStoppedWhileItWaits(t *testing.T) {
	c, _, _ := platform(t, step{503, "", nil})
	ctx, stop := context.WithCancel(context.Background())
	c.Sleep = func(ctx context.Context, _ time.Duration) error { stop(); return ctx.Err() }
	if _, err := c.Get(ctx, "groups", "g1"); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestRetryAfter(t *testing.T) {
	now := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	for is, want := range map[string]time.Duration{"0": 0, "7": 7 * time.Second, "99999": 5 * time.Minute, "Fri, 01 Jan 2027 00:00:20 GMT": 20 * time.Second, "Thu, 31 Dec 2026 00:00:00 GMT": 0} {
		got, ok := retryAfter(http.Header{"Retry-After": {is}}, now)
		if !ok || got < want || got > want+time.Second {
			t.Errorf("%q: %s %v", is, got, ok)
		}
	}
	for _, is := range []string{"", "-1", "soon"} {
		if _, ok := retryAfter(http.Header{"Retry-After": {is}}, now); ok {
			t.Errorf("%q was understood", is)
		}
	}
}

func TestWhatThePlatformRefuses(t *testing.T) {
	c, _, _ := platform(t, step{422, `{"error":{"code":"validation_failed","message":"The request did not pass validation.","requestId":"r-1","details":[{"path":"body.value.policy.steps[0].name","message":"is empty"}]}}`, nil})
	_, err := c.Create(context.Background(), "groups", map[string]any{"name": ""})
	var r *Refusal
	if !errors.As(err, &r) || r.Status != 422 || r.Code != "validation_failed" || r.RequestID != "r-1" || len(r.Fields) != 1 || r.Fields[0].Message != "is empty" {
		t.Fatalf("%+v", r)
	}
	if words := err.Error(); !strings.Contains(words, "policy.steps[0].name: is empty") {
		t.Fatal(words)
	}
	c, _, _ = platform(t, step{409, `{"error":{"code":"conflict","message":"There is one already.","details":{"reason":"exists","kind":"groups","id":"g7"}}}`, nil})
	if _, err = c.Create(context.Background(), "groups", nil); Exists(err) != "g7" {
		t.Fatal(err)
	}
	c, _, _ = platform(t, step{403, `{"error":{"code":"insufficient_scope","message":"The token may not.","details":{"requiredScopes":["settings_people:write"]}}}`, nil})
	if _, err = c.Create(context.Background(), "groups", nil); !strings.Contains(err.Error(), "settings_people:write") || Exists(err) != "" {
		t.Fatal(err)
	}
	// a proxy in between speaks no JSON
	c, _, _ = platform(t, step{403, "<html>blocked</html>", nil})
	if _, err = c.Create(context.Background(), "groups", nil); !Is(err, 403) || err.Error() == "" {
		t.Fatal(err)
	}
	c, _, _ = platform(t, step{200, "<html>a page</html>", nil})
	if _, err = c.Get(context.Background(), "groups", "g1"); err == nil || !strings.Contains(err.Error(), "Is the address the one of the platform?") {
		t.Fatal(err)
	}
}

func TestAListIsReadOnceForMany(t *testing.T) {
	first := `{"items":[` + item + `],"nextCursor":"a b"}`
	second := `{"items":[{"kind":"groups","id":"g2","value":{},"about":{},"etag":"\"2\""}],"nextCursor":null}`
	c, asked, _ := platform(t, step{200, first, nil}, step{200, second, nil}, step{404, `{"error":{"code":"not_found","message":"Not found."}}`, nil}, step{204, "", nil}, step{200, first, nil}, step{200, second, nil})
	ctx := context.Background()
	done := make(chan error)
	for range 20 {
		go func() {
			is, err := c.Find(ctx, "groups", "g2")
			if err == nil && (is == nil || is.ID != "g2") {
				err = errors.New("it was not found")
			}
			done <- err
		}()
	}
	for range 20 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if len(*asked) != 2 || !strings.Contains((*asked)[1], "cursor=a+b") {
		t.Fatal(*asked)
	}
	// one that the list does not have is asked for by itself
	if is, err := c.Find(ctx, "groups", "g9"); is != nil || err != nil || len(*asked) != 3 {
		t.Fatal(is, err, *asked)
	}
	// after something was written the list is read again
	if err := c.Delete(ctx, "groups", "g/1"); err != nil {
		t.Fatal(err)
	}
	if (*asked)[3] != "DELETE /api/v1/orgs/"+org+"/config/groups/g%2F1 *" {
		t.Fatal((*asked)[3])
	}
	if _, err := c.Find(ctx, "groups", "g2"); err != nil || len(*asked) != 6 {
		t.Fatal(err, *asked)
	}
	// and after a while too
	now := c.Now()
	c.Now = func() time.Time { return now.Add(ListFor + time.Second) }
	if _, err := c.List(ctx, "groups"); err != nil || len(*asked) == 6 {
		t.Fatal(err, *asked)
	}
}

func TestWhatIsSent(t *testing.T) {
	c, asked, _ := platform(t, step{200, item, nil})
	ctx := context.Background()
	if _, err := c.Change(ctx, "groups", "g1", map[string]any{"amountUsd": json.Number("0.1"), "owner": nil}, `"1"`, true); err != nil {
		t.Fatal(err)
	}
	if want := "PATCH /api/v1/orgs/" + org + `/config/groups/g1 "1" {"value":{"amountUsd":0.1,"owner":null},"managedByCode":true}`; (*asked)[0] != want {
		t.Fatalf("%s\nand not\n%s", (*asked)[0], want)
	}
}

func TestDeletedAlready(t *testing.T) {
	c, _, _ := platform(t, step{404, "", nil})
	if err := c.Delete(context.Background(), "groups", "g1"); err != nil {
		t.Fatal(err)
	}
}

func TestTheOrganisationByName(t *testing.T) {
	c, asked, _ := platform(t, step{200, `{"items":[{"id":"o1","slug":"acme-dev","name":"Acme"},{"id":"o2","slug":"globex-dev","name":"Globex"}]}`, nil})
	c.org = "Globex-Dev"
	for range 2 {
		if id, err := c.Org(context.Background()); id != "o2" || err != nil {
			t.Fatal(id, err)
		}
	}
	if len(*asked) != 1 {
		t.Fatal(*asked)
	}
	c, _, _ = platform(t, step{200, `{"items":[{"id":"o1","slug":"acme-dev","name":"Acme"}]}`, nil})
	c.org = "umbrella"
	if _, err := c.Org(context.Background()); err == nil || !strings.Contains(err.Error(), "acme-dev") {
		t.Fatal(err)
	}
}

func TestTheNameNeedsAScope(t *testing.T) {
	refused := step{status: 403, body: `{"error":{"code":"insufficient_scope","message":"No.","details":{"requiredScopes":["org:read"]}}}`}
	c, _, _ := platform(t, refused)
	c.org = "acme"
	if _, err := c.List(context.Background(), "groups"); err == nil || err.Error() != `To find the organisation "acme" by its name the token needs the scope org:read too. With the id of the organisation instead of the name it does not.` {
		t.Error(err)
	}
	c, _, _ = platform(t, refused)
	if _, err := c.List(context.Background(), "groups"); err == nil || err.Error() != "No.\nThe token needs the scope org:read." {
		t.Error(err)
	}
}

func TestIsOffAsksOnce(t *testing.T) {
	c, asked, _ := platform(t, step{status: 403, body: `{"error":{"code":"insufficient_scope","message":"No."}}`}, step{status: 200, body: `{"kinds":[{"kind":"groups","isOn":true},{"kind":"budgets","isOn":false}]}`})
	if _, err := c.IsOff(context.Background(), "groups"); err == nil {
		t.Error("the refusal is not said")
	}
	for kind, want := range map[string]bool{"groups": false, "budgets": true, "unicorns": false} {
		if off, err := c.IsOff(context.Background(), kind); err != nil || off != want {
			t.Errorf("%s: %v %v", kind, off, err)
		}
	}
	if len(*asked) != 2 {
		t.Errorf("asked %v", *asked)
	}
}

func TestClaim(t *testing.T) {
	c, _, _ := platform(t, step{200, "", nil})
	if !c.Claim("groups", "g1") || c.Claim("groups", "g1") || !c.Claim("roles", "g1") {
		t.Fatal("the first one is the only first one")
	}
}

// A platform that is older than the provider answers for a kind that it does not know as if there were no such page, or that the name is wrong.
func TestAnOlderPlatform(t *testing.T) {
	for _, answer := range []step{
		{404, `{"error":{"code":"not_found","message":"There is no such address."}}`, nil},
		{400, `{"error":{"code":"validation_failed","message":"The request is not valid.","details":[{"path":"params.kind","message":"Unknown."}]}}`, nil},
	} {
		c, _, _ := platform(t, answer)
		if _, err := c.Find(context.Background(), "unicorns", "u1"); err == nil || !strings.Contains(err.Error(), "knows nothing of `unicorns`. It is older than this provider") {
			t.Error(err)
		}
	}
	// what says nothing about the kind keeps its own words
	c, _, _ := platform(t, step{403, `{"error":{"code":"insufficient_scope","message":"No."}}`, nil})
	if _, err := c.List(context.Background(), "groups"); err == nil || strings.Contains(err.Error(), "older") {
		t.Error(err)
	}
}
