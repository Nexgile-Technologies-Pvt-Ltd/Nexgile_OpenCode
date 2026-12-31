package main

import (
	"bufio"
	"encoding/json"
	"io"
	"sync"
)

// The ports of the small machine on which `guest` listens for `machine`. They are bound to the network card, which only
// `machine` is behind: a container has other cards and reaches none of them.
const (
	inboundPort = 1 // "PORT <n>\n", then the bytes of a connection to that port
	apiPort     = 2 // the Docker API, as on /run/docker.sock
	controlPort = 3 // one JSON object in a line, both ways
)

// toGuest is what `machine` says to `guest`.
type toGuest struct {
	// The ports that were told with this number can be reached from the workspace.
	Told int `json:"told,omitempty"`
	// The free space of the workspace's disk, in bytes
	Free *int64 `json:"free,omitempty"`
	// End Docker within so many seconds, write everything to the disk and power off.
	Stop int `json:"stop,omitempty"`
}

// fromGuest is what `guest` says to `machine`.
type fromGuest struct {
	Ready bool `json:"ready,omitempty"`
	// The open ports, and a number to answer with
	Ports *[]int `json:"ports,omitempty"`
	Tell  int    `json:"tell,omitempty"`
	// Say now what is free on the workspace's disk
	Free   bool   `json:"free,omitempty"`
	Usage  *usage `json:"usage,omitempty"`
	Failed string `json:"failed,omitempty"`
}

type usage struct {
	Containers  int   `json:"containers"`
	DiskUsed    int64 `json:"diskUsed"`
	DiskTotal   int64 `json:"diskTotal"`
	MemoryUsed  int64 `json:"memoryUsed"`
	MemoryTotal int64 `json:"memoryTotal"`
}

// lines writes JSON objects, one in each line, from any goroutine.
type lines struct {
	mu sync.Mutex
	w  io.Writer
}

func (l *lines) say(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	_, err = l.w.Write(append(b, '\n'))
	return err
}

// eachLine calls f with every JSON object until the reader ends. A line that is none is left out.
func eachLine[T any](r io.Reader, f func(T)) {
	in := bufio.NewReaderSize(r, 64<<10)
	for {
		line, err := in.ReadBytes('\n')
		if len(line) > 0 {
			var v T
			if json.Unmarshal(line, &v) == nil {
				f(v)
			}
		}
		if err != nil {
			return
		}
	}
}
