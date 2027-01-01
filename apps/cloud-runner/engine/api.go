package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// api passes the Docker API on to the engine as it is, but for three things: a container that starts is told as started
// only when its ports can be reached from the workspace, what a workspace does not allow is refused with a sentence
// (rules.go), and nothing new is put on a disk that is almost full. Every request is read here, so none reaches the engine
// that the rules did not see. A container that is given the engine's socket gets this
// one.
type api struct {
	socket string
	room   func() room
	// The same, asked again: what somebody has just deleted counts
	newRoom func() room
	// Returns when the ports that are open now can be reached from the workspace
	portsTold func()
}

const (
	maxBody = 4 << 20
	// How long a request waits for the room that was made a moment ago, before it is refused
	roomWithin = 2 * time.Second
	roomEvery  = 100 * time.Millisecond
)

var (
	mountsFolders   = regexp.MustCompile(`^(?:/v[0-9.]+)?/containers/([^/]+)/(?:start|restart)$`)
	startsContainer = regexp.MustCompile(`^(?:/v[0-9.]+)?/containers/[^/]+/(?:start|restart|unpause)$`)
	// Requests that turn into a connection both ways: the terminal of a container, a command in one, a build
	becomesStream = regexp.MustCompile(`^(?:/v[0-9.]+)?/(?:containers/[^/]+/attach|exec/[^/]+/start|session|grpc)$`)
)

func (a *api) handler() http.Handler {
	to, _ := url.Parse("http://docker")
	engine := &http.Transport{
		DialContext:        func(ctx context.Context, _, _ string) (net.Conn, error) { return a.dial(ctx) },
		DisableCompression: true,
		MaxIdleConns:       32,
	}
	pass := &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(to)
			r.Out.Host = r.In.Host
		},
		Transport:     engine,
		FlushInterval: -1,
		ModifyResponse: func(r *http.Response) error {
			if r.StatusCode < 300 && startsContainer.MatchString(r.Request.URL.Path) {
				a.portsTold()
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			sayNo(w, http.StatusBadGateway, "Docker does not answer: "+err.Error())
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			why := noRoom(r.URL.Path, a.room())
			for end := time.Now().Add(roomWithin); why != "" && a.newRoom != nil && time.Now().Before(end); {
				if why = noRoom(r.URL.Path, a.newRoom()); why != "" {
					time.Sleep(roomEvery)
				}
			}
			if why != "" {
				sayNo(w, http.StatusInsufficientStorage, why)
				return
			}
			if rule := ruleFor(r.URL.Path); rule != nil {
				b, ok := wholeBody(w, r)
				if !ok {
					return
				}
				// Docker itself is content with a bracket too many behind it, and does what stands before
				if len(bytes.TrimSpace(b)) > 0 && !json.Valid(b) {
					sayNo(w, http.StatusBadRequest, "The request is not valid JSON.")
					return
				}
				if why := rule(b); why != "" {
					sayNo(w, http.StatusForbidden, why)
					return
				}
				r.Body, r.ContentLength = io.NopCloser(bytes.NewReader(b)), int64(len(b))
			}
			if m := mountsFolders.FindStringSubmatch(r.URL.Path); m != nil {
				if why := mountsRule(&http.Client{Transport: engine}, m[1]); why != "" {
					sayNo(w, http.StatusForbidden, why)
					return
				}
			}
			if becomesStream.MatchString(r.URL.Path) {
				a.stream(w, r)
				return
			}
		}
		pass.ServeHTTP(w, r)
	})
}

func (a *api) dial(ctx context.Context) (net.Conn, error) {
	var d net.Dialer
	return d.DialContext(ctx, "unix", a.socket)
}

// wholeBody reads all of a request that is not long.
func wholeBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	b, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	if err != nil || len(b) > maxBody {
		sayNo(w, http.StatusBadRequest, "The request is too long.")
		return nil, false
	}
	return b, true
}

// mountsRule looks at the folders of a container again when it starts, which is when they are mounted: a link may lead
// somewhere else by then, and a volume may be from before a rule. What the engine does not find it says itself.
func mountsRule(engine *http.Client, id string) string {
	ask := func(path string, v any) bool {
		res, err := engine.Get("http://docker" + path)
		if err != nil {
			return false
		}
		defer res.Body.Close()
		return res.StatusCode == http.StatusOK && json.NewDecoder(res.Body).Decode(v) == nil
	}
	var c struct {
		Mounts []struct{ Type, Name, Source string }
	}
	ask("/containers/"+url.PathEscape(id)+"/json", &c)
	for _, m := range c.Mounts {
		switch m.Type {
		case "bind":
			if why := folderRule(m.Source); why != "" {
				return why
			}
		case "volume":
			var v struct{ Options map[string]string }
			ask("/volumes/"+url.PathEscape(m.Name), &v)
			if why := optionsRule(v.Options); why != "" {
				return why
			}
		}
	}
	return ""
}

// stream sends the request and then passes bytes both ways, each until its own end: `docker run -i` closes its input first
// and goes on to read, for which a reverse proxy has no patience. More than the request goes to the engine only when it has
// said that the connection is a stream now: else it would read the rest as requests, which no rule has seen.
func (a *api) stream(w http.ResponseWriter, r *http.Request) {
	body, ok := wholeBody(w, r)
	if !ok {
		return
	}
	// Not the request's context: it ends with the client's input, which `docker run -i` closes at once
	out, err := a.dial(context.Background())
	if err != nil {
		sayNo(w, http.StatusBadGateway, "Docker does not answer: "+err.Error())
		return
	}
	var request bytes.Buffer
	request.WriteString("POST " + r.URL.RequestURI() + " HTTP/1.1\r\nHost: " + r.Host + "\r\n")
	if len(body) > 0 || r.Header.Get("Upgrade") == "" {
		request.WriteString("Content-Length: " + strconv.Itoa(len(body)) + "\r\n")
	}
	_ = r.Header.WriteSubset(&request, map[string]bool{"Host": true, "Content-Length": true, "Expect": true})
	request.WriteString("\r\n")
	request.Write(body)
	_, err = out.Write(request.Bytes())
	var head []byte
	from := bufio.NewReader(out)
	if err == nil {
		head, err = readHead(from)
	}
	var res *http.Response
	if err == nil {
		res, err = http.ReadResponse(bufio.NewReader(io.MultiReader(bytes.NewReader(head), from)), r)
	}
	if err != nil {
		out.Close()
		sayNo(w, http.StatusBadGateway, "Docker does not answer: "+err.Error())
		return
	}
	if !isStream(res) {
		defer out.Close()
		for name, values := range res.Header {
			if name != "Connection" {
				w.Header()[name] = values
			}
		}
		w.WriteHeader(res.StatusCode)
		_, _ = io.Copy(w, res.Body)
		return
	}
	in, buffered, err := http.NewResponseController(w).Hijack()
	if err != nil {
		out.Close()
		sayNo(w, http.StatusInternalServerError, err.Error())
		return
	}
	_ = in.SetDeadline(time.Time{})
	if _, err := in.Write(head); err != nil {
		in.Close()
		out.Close()
		return
	}
	join(readBefore(in, buffered.Reader), readBefore(out, from))
}

const maxHead = 64 << 10

// readHead reads the head of an answer, with the empty line behind it.
func readHead(r *bufio.Reader) ([]byte, error) {
	var head []byte
	for {
		line, err := r.ReadSlice('\n')
		if head = append(head, line...); err != nil {
			return nil, err
		}
		if len(head) > maxHead {
			return nil, errors.New("its answer is too long")
		}
		if len(bytes.TrimRight(line, "\r\n")) == 0 {
			return head, nil
		}
	}
}

// isStream: whether the engine has handed over the connection. It says so with 101, or to a client that did not ask for
// that with a type of its own and no length.
func isStream(r *http.Response) bool {
	if r.StatusCode == http.StatusSwitchingProtocols {
		return true
	}
	switch r.Header.Get("Content-Type") {
	case "application/vnd.docker.raw-stream", "application/vnd.docker.multiplexed-stream":
		return r.StatusCode == http.StatusOK && r.ContentLength < 0 && len(r.TransferEncoding) == 0
	}
	return false
}

// readBefore is the connection with what a reader of it holds already.
func readBefore(c net.Conn, r *bufio.Reader) net.Conn {
	rest, _ := r.Peek(r.Buffered())
	return &prefixed{Conn: c, rest: append([]byte(nil), rest...)}
}

func sayNo(w http.ResponseWriter, status int, message string) {
	b, _ := json.Marshal(map[string]string{"message": message})
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	w.WriteHeader(status)
	_, _ = w.Write(b)
}

// serveAPI serves until the listener is closed.
func serveAPI(l net.Listener, h http.Handler) {
	server := &http.Server{Handler: h}
	if err := server.Serve(l); err != nil && !errors.Is(err, net.ErrClosed) && !strings.Contains(err.Error(), "closed") {
		return
	}
}
