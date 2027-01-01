package main

import (
	"bufio"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// engineOf serves `h` as Docker's engine behind the filter and returns a client of the filter.
func engineOf(t *testing.T, a *api, h http.Handler) (*http.Client, func() net.Conn) {
	t.Helper()
	folder := t.TempDir()
	a.socket = filepath.Join(folder, "engine.sock")
	if a.room == nil {
		a.room = func() room { return room{workspace: -1, docker: -1} }
	}
	if a.portsTold == nil {
		a.portsTold = func() {}
	}
	inner, err := net.Listen("unix", a.socket)
	if err != nil {
		t.Fatal(err)
	}
	outer, err := net.Listen("unix", filepath.Join(folder, "api.sock"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { inner.Close(); outer.Close() })
	go func() { _ = http.Serve(inner, h) }()
	go serveAPI(outer, a.handler())
	dial := func() net.Conn {
		c, err := net.Dial("unix", outer.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		return c
	}
	return &http.Client{Transport: &http.Transport{Dial: func(_, _ string) (net.Conn, error) { return dial(), nil }}}, dial
}

func post(t *testing.T, c *http.Client, path, body string) (int, string) {
	t.Helper()
	res, err := c.Post("http://docker"+path, "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	var said struct{ Message string }
	if json.Unmarshal(b, &said) == nil && said.Message != "" {
		return res.StatusCode, said.Message
	}
	return res.StatusCode, string(b)
}

func TestTheFilterPassesOnWhatIsAllowed(t *testing.T) {
	var told, asked atomic.Int32
	free := room{workspace: -1, docker: -1}
	client, _ := engineOf(t, &api{portsTold: func() { told.Add(1) }, room: func() room { return free }}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		b, _ := io.ReadAll(r.Body)
		if r.URL.Path == "/containers/broken/start" {
			w.WriteHeader(http.StatusInternalServerError)
		}
		_, _ = io.WriteString(w, r.Method+" "+r.URL.Path+" "+string(b))
	}))
	if status, got := post(t, client, "/v1.52/containers/create", `{"Image":"x"}`); status != 200 || got != `POST /v1.52/containers/create {"Image":"x"}` {
		t.Fatalf("%d %q", status, got)
	}
	before := asked.Load()
	if status, got := post(t, client, "/v1.52/containers/create", `{"HostConfig":{"Privileged":true}}`); status != 403 || !strings.HasPrefix(got, "Not allowed in a workspace: --privileged.") {
		t.Fatalf("%d %q", status, got)
	}
	if status, _ := post(t, client, "/v1.52/containers/create", `"`+strings.Repeat("a", maxBody)+`"`); status != 400 {
		t.Fatalf("too long: %d", status)
	}
	if asked.Load() != before {
		t.Fatal("the engine saw a refused request")
	}
	if told.Load() != 0 {
		t.Fatal("ports before a start")
	}
	for _, path := range []string{"/containers/x/start", "/v1.52/containers/x/restart", "/containers/broken/start", "/containers/x/stop"} {
		post(t, client, path, "")
	}
	if told.Load() != 2 {
		t.Fatalf("%d waits for ports, not 2", told.Load())
	}
	free = room{workspace: 5 << 20, docker: 1 << 40}
	if status, got := post(t, client, "/images/create?fromImage=x", ""); status != 507 || !strings.Contains(got, "5 MB are left") {
		t.Fatalf("%d %q", status, got)
	}
}

// `docker system prune && docker build`: what was deleted is off the workspace's disk a moment later, and nobody is refused for that moment.
func TestRoomThatWasMadeAMomentAgoCounts(t *testing.T) {
	small, large := room{workspace: 5 << 20, docker: 1 << 40}, room{workspace: 5 << 30, docker: 1 << 40}
	var looks atomic.Int32
	until := int32(3)
	client, _ := engineOf(t, &api{portsTold: func() {}, room: func() room { return small }, newRoom: func() room {
		if looks.Add(1) < until {
			return small
		}
		return large
	}}, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	if status, got := post(t, client, "/v1.52/containers/create", `{"Image":"x"}`); status != 200 || looks.Load() != 3 {
		t.Fatalf("%d %q after %d looks", status, got, looks.Load())
	}
	until = 1 << 30
	began := time.Now()
	if status, got := post(t, client, "/v1.52/containers/create", `{"Image":"x"}`); status != 507 || !strings.Contains(got, "5 MB are left") || time.Since(began) > roomWithin+time.Second {
		t.Fatalf("%d %q after %s", status, got, time.Since(began))
	}
}

// What Docker reads and no rule has read. Its decoder takes the first value and is content with a `}` or `]` behind it.
func TestABodyThatTheRulesCannotReadGoesNowhere(t *testing.T) {
	var asked atomic.Int32
	client, _ := engineOf(t, &api{}, http.HandlerFunc(func(http.ResponseWriter, *http.Request) { asked.Add(1) }))
	for _, body := range []string{`{"HostConfig":{"Privileged":true}}}`, `{"HostConfig":{"Privileged":true}}]`, `{"HostConfig":{"Privileged":true}} {}`, `{"HostConfig":{"Privileged":true`, `not json`} {
		if status, got := post(t, client, "/v1.52/containers/create", body); status != 400 || !strings.Contains(got, "not valid JSON") {
			t.Errorf("%s: %d %q", body, status, got)
		}
	}
	if status, got := post(t, client, "/v1.52/containers/create", `{"HostConfig":{"CapAdd":"ALL"}}`); status != 403 || !strings.Contains(got, "CapAdd") {
		t.Errorf("a word for a list: %d %q", status, got)
	}
	if asked.Load() != 0 {
		t.Fatalf("the engine saw %d of them", asked.Load())
	}
	if status, got := post(t, client, "/volumes/create", ""); status != 200 {
		t.Errorf("nothing at all: %d %q", status, got)
	}
}

// Docker answers `exec start` of a command that is not there like any request, and waits for the next one on the same
// connection. Nobody may send that one past the rules.
func TestWhatFollowsAStreamThatIsNoneIsARequestLikeOthers(t *testing.T) {
	var seen []string
	_, dial := engineOf(t, &api{}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		seen = append(seen, r.URL.Path+" "+string(b))
		sayNo(w, http.StatusNotFound, "No such exec instance")
	}))
	request := func(path, body, more string) string {
		return "POST " + path + " HTTP/1.1\r\nHost: docker\r\nContent-Length: " + strconv.Itoa(len(body)) + "\r\n" + more + "\r\n" + body
	}
	const upgrade = "Connection: Upgrade\r\nUpgrade: tcp\r\n"
	c := dial()
	_ = c.SetDeadline(time.Now().Add(10 * time.Second))
	_, _ = io.WriteString(c, request("/exec/none/start", `{"Tty":false}`, upgrade)+request("/containers/create", `{"HostConfig":{"Privileged":true}}`, ""))
	in := bufio.NewReader(c)
	for _, want := range []int{404, 403} {
		res, err := http.ReadResponse(in, nil)
		if err != nil || res.StatusCode != want {
			t.Fatalf("%v %v, not %d", res, err, want)
		}
		_, _ = io.Copy(io.Discard, res.Body)
	}
	if len(seen) != 1 || seen[0] != `/exec/none/start {"Tty":false}` {
		t.Fatalf("the engine saw %q", seen)
	}
}

// The folders of a container are mounted when it starts, not when it is made: a link may lead somewhere else by then, and a
// disk of Docker may have a volume from before a rule.
func TestTheFoldersOfAContainerAreLookedAtAgainWhenItStarts(t *testing.T) {
	home, err := os.MkdirTemp(".", "start-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(home)
	home, _ = filepath.Abs(home)
	link := filepath.Join(home, "link")
	if err := os.Symlink(home, link); err != nil {
		t.Fatal(err)
	}
	options := `{"type":"tmpfs","device":"tmpfs"}`
	var started atomic.Int32
	client, _ := engineOf(t, &api{}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /containers/x y/json":
			_, _ = io.WriteString(w, `{"Mounts":[{"Type":"volume","Name":"kept","Source":"/opt/x/_data"},{"Type":"bind","Source":"`+link+`"},{"Type":"bind","Source":"/var/run/docker.sock"}]}`)
		case "GET /volumes/kept":
			_, _ = io.WriteString(w, `{"Options":`+options+`}`)
		case "POST /v1.52/containers/x y/start", "POST /containers/x y/restart", "POST /containers/gone/start":
			started.Add(1)
		default:
			sayNo(w, http.StatusNotFound, "No such container")
		}
	}))
	start := func(path string, want int, says string) {
		t.Helper()
		if status, got := post(t, client, path, ""); status != want || !strings.Contains(got, says) {
			t.Fatalf("%s: %d %q", path, status, got)
		}
	}
	start("/v1.52/containers/x%20y/start", 200, "")
	start("/containers/gone/start", 200, "")
	_ = os.Remove(link)
	if err := os.Symlink("/proc", link); err != nil {
		t.Fatal(err)
	}
	start("/v1.52/containers/x%20y/start", 403, "a mount of /proc")
	start("/containers/x%20y/restart", 403, "a mount of /proc")
	_ = os.Remove(link)
	start("/containers/x%20y/restart", 200, "")
	options = `{"type":"proc","device":"proc"}`
	start("/v1.52/containers/x%20y/start", 403, "a volume of the type proc")
	if started.Load() != 3 {
		t.Fatalf("%d starts", started.Load())
	}
}

func TestInputEndsBeforeOutput(t *testing.T) {
	_, dial := engineOf(t, &api{}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, in, err := http.NewResponseController(w).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer c.Close()
		_, _ = io.WriteString(c, "HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n")
		b, _ := io.ReadAll(in)
		time.Sleep(20 * time.Millisecond)
		_, _ = io.WriteString(c, "read "+string(b))
	}))
	c := dial()
	_, _ = io.WriteString(c, "POST /v1.52/containers/x/attach?stdin=1 HTTP/1.1\r\nHost: docker\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: 0\r\n\r\nhello")
	if err := closeWrite(c); err != nil {
		t.Fatal(err)
	}
	in := bufio.NewReader(c)
	res, err := http.ReadResponse(in, nil)
	if err != nil || res.StatusCode != 101 {
		t.Fatalf("%v %v", res, err)
	}
	if b, _ := io.ReadAll(in); string(b) != "read hello" {
		t.Fatalf("%q", b)
	}
}

func TestAnEngineThatIsGone(t *testing.T) {
	a := &api{socket: filepath.Join(t.TempDir(), "none.sock"), room: func() room { return room{-1, -1} }, portsTold: func() {}}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go serveAPI(l, a.handler())
	for _, path := range []string{"/containers/create", "/exec/x/start"} {
		res, err := http.Post("http://"+l.Addr().String()+path, "application/json", strings.NewReader("{}"))
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != 502 || !strings.Contains(string(b), "Docker does not answer") {
			t.Fatalf("%s: %d %q", path, res.StatusCode, b)
		}
	}
}
