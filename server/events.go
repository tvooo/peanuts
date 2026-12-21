package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"
)

const (
	keepAlive = 25 * time.Second
	// The CLI changes access and tokens in another process.
	recheck = 2 * time.Second
)

func (s *server) handleEvents(w http.ResponseWriter, r *http.Request) {
	t, err := s.authenticate(r)
	if err != nil {
		s.fail(w, err)
		return
	}
	ctx := r.Context()
	spaces, err := spacesOf(ctx, s.db, t.person)
	if err != nil {
		s.fail(w, err)
		return
	}
	rc := http.NewResponseController(w)
	rc.SetReadDeadline(time.Time{})
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)

	sent := map[string]int64{}
	send := func() error {
		seqs, err := s.seqs(ctx, spaces)
		if err != nil {
			return err
		}
		for _, sp := range spaces {
			seq, readable := seqs[sp.ID]
			last, known := sent[sp.ID]
			if !readable || (known && last == seq) {
				continue
			}
			sent[sp.ID] = seq
			if _, err := fmt.Fprintf(w, "data: {\"space\":\"%s\",\"seq\":%d}\n\n", sp.ID, seq); err != nil {
				return err
			}
		}
		return rc.Flush()
	}

	alive, check := time.NewTicker(keepAlive), time.NewTicker(recheck)
	defer alive.Stop()
	defer check.Stop()
	for {
		wake := s.hub.wait()
		if err := send(); err != nil {
			return
		}
	waiting:
		for {
			select {
			case <-ctx.Done():
				return
			case <-s.done:
				return
			case <-wake:
				break waiting
			case <-alive.C:
				if _, err := fmt.Fprint(w, ": \n\n"); err != nil || rc.Flush() != nil {
					return
				}
			case <-check.C:
				now, err := spacesOf(ctx, s.db, t.person)
				if err != nil {
					return
				}
				_, err = s.authenticate(r)
				if errors.Is(err, errUnauthorized) || !sameAccess(now, spaces) {
					// Clients sync on it, and so learn what changed.
					fmt.Fprint(w, "event: end\ndata: {}\n\n")
					rc.Flush()
					return
				}
				if err != nil {
					return
				}
			}
		}
	}
}

func sameAccess(a, b []space) bool {
	return slices.EqualFunc(a, b, func(x, y space) bool { return x.ID == y.ID && x.Access == y.Access })
}

// seqs returns the highest seq of each readable space.
func (s *server) seqs(ctx context.Context, spaces []space) (map[string]int64, error) {
	seqs := map[string]int64{}
	for _, sp := range spaces {
		if sp.Access != "write" {
			continue
		}
		var seq int64
		err := s.db.QueryRowContext(ctx, "SELECT coalesce(max(seq), 0) FROM cells WHERE space = ?", sp.ID).Scan(&seq)
		if err != nil {
			return nil, err
		}
		seqs[sp.ID] = seq
	}
	return seqs, nil
}
