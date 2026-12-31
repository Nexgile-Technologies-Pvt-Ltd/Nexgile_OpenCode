package main

import (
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
// (rules.go), and nothing new is put on a disk that is almost full. A container that is given the engine's socket gets this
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
	startsContainer = regexp.MustCompile(`^(?:/v[0-9.]+)?/containers/[^/]+/(?:start|restart|unpause)$`)
	// Requests that turn into a connection both ways: the terminal of a container, a command in one, a build
	becomesStream = regexp.MustCompile(`^(?:/v[0-9.]+)?/(?:containers/[^/]+/attach|exec/[^/]+/start|session|grpc)$`)
)

func (a *api) handler() http.Handler {
	to, _ := url.Parse("http://docker")
	pass := &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(to)
			r.Out.Host = r.In.Host
		},
		Transport: &http.Transport{
			DialContext:        func(ctx context.Context, _, _ string) (net.Conn, error) { return a.dial(ctx) },
			DisableCompression: true,
			MaxIdleConns:       32,
		},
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
				b, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
				if err != nil || len(b) > maxBody {
					sayNo(w, http.StatusBadRequest, "The request is too long.")
					return
				}
				if why := rule(b); why != "" {
					sayNo(w, http.StatusForbidden, why)
					return
				}
				r.Body, r.ContentLength = io.NopCloser(bytes.NewReader(b)), int64(len(b))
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

// stream sends the request and then passes bytes both ways, each until its own end: `docker run -i` closes its input first
// and goes on to read, for which a reverse proxy has no patience.
func (a *api) stream(w http.ResponseWriter, r *http.Request) {
	// Not the request's context: it ends with the client's input, which `docker run -i` closes at once
	out, err := a.dial(context.Background())
	if err != nil {
		sayNo(w, http.StatusBadGateway, "Docker does not answer: "+err.Error())
		return
	}
	in, buffered, err := http.NewResponseController(w).Hijack()
	if err != nil {
		out.Close()
		sayNo(w, http.StatusInternalServerError, err.Error())
		return
	}
	_ = in.SetDeadline(time.Time{})
	var head bytes.Buffer
	head.WriteString("POST " + r.URL.RequestURI() + " HTTP/1.1\r\nHost: " + r.Host + "\r\n")
	if r.ContentLength >= 0 && r.Header.Get("Upgrade") == "" || r.ContentLength > 0 {
		head.WriteString("Content-Length: " + strconv.FormatInt(r.ContentLength, 10) + "\r\n")
	}
	_ = r.Header.WriteSubset(&head, map[string]bool{"Host": true, "Content-Length": true})
	head.WriteString("\r\n")
	if _, err := out.Write(head.Bytes()); err != nil {
		in.Close()
		out.Close()
		return
	}
	rest, _ := buffered.Reader.Peek(buffered.Reader.Buffered())
	join(&prefixed{Conn: in, rest: append([]byte(nil), rest...)}, out)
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
