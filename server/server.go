package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"sync"
	"time"
)

type server struct {
	db    *sql.DB
	now   func() int64
	hub   *hub
	pairs attempts
	done  <-chan struct{}
}

func newServer(db *sql.DB, done <-chan struct{}) *server {
	return &server{db: db, now: func() int64 { return time.Now().UnixMilli() }, hub: newHub(), done: done}
}

func (s *server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /sync", s.handleSync)
	mux.HandleFunc("GET /events", s.handleEvents)
	mux.HandleFunc("POST /pair", s.handlePair)
	mux.HandleFunc("POST /codes", s.handleCodes)
	mux.HandleFunc("POST /spaces", s.handleSpaces)
	protection := http.NewCrossOriginProtection()
	protection.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { s.fail(w, errCrossOrigin) }))
	return protection.Handler(mux)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	var body bytes.Buffer
	enc := json.NewEncoder(&body)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		log.Print(err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	w.Write(body.Bytes())
}

func (s *server) fail(w http.ResponseWriter, err error) {
	var e *apiError
	if !errors.As(err, &e) {
		log.Print(err)
		e = &apiError{status: 500, code: "internal"}
	}
	body := map[string]any{"error": e.code, "serverTime": s.now()}
	if e.database != "" {
		body["database"] = e.database
	}
	writeJSON(w, e.status, body)
}

// hub wakes event streams after a change.
type hub struct {
	mu   sync.Mutex
	wake chan struct{}
}

func newHub() *hub { return &hub{wake: make(chan struct{})} }

func (h *hub) wait() <-chan struct{} {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.wake
}

func (h *hub) notify() {
	h.mu.Lock()
	defer h.mu.Unlock()
	close(h.wake)
	h.wake = make(chan struct{})
}
