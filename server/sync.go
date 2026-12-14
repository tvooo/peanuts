package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

const (
	maxPush    = 500
	maxPage    = 5000
	maxBody    = 4 << 20
	maxValue   = 65536
	maxAheadMs = 300000
)

var (
	spacePattern = regexp.MustCompile(`^s_[0-9a-f]{32}$`)
	namePattern  = regexp.MustCompile(`^[A-Za-z0-9_]{1,64}$`)
	hlcPattern   = regexp.MustCompile(`^[0-9]{13}-[0-9a-f]{4}-[0-9a-f]{16}$`)
)

type cell struct {
	Space  string `json:"space"`
	Record string `json:"record"`
	Field  string `json:"field"`
	Value  string `json:"value"`
	HLC    string `json:"hlc"`
	Seq    int64  `json:"seq"`
}

type pushedCell struct {
	Space, Record, Field, HLC string
	Value                     *string
}

type syncRequest struct {
	Protocol *int             `json:"protocol"`
	Database *string          `json:"database"`
	Push     *[]pushedCell    `json:"push"`
	Cursors  map[string]int64 `json:"cursors"`
}

type syncResponse struct {
	Database   string           `json:"database"`
	ServerTime int64            `json:"serverTime"`
	Spaces     []space          `json:"spaces"`
	Cells      []cell           `json:"cells"`
	Cursors    map[string]int64 `json:"cursors"`
	More       bool             `json:"more"`
}

type apiError struct {
	status   int
	code     string
	database string
}

func (e *apiError) Error() string { return e.code }

var (
	errBadRequest   = &apiError{status: 400, code: "bad_request"}
	errProtocol     = &apiError{status: 400, code: "unsupported_protocol"}
	errUnauthorized = &apiError{status: 401, code: "unauthorized"}
	errBadCode      = &apiError{status: 403, code: "bad_code"}
	errCrossOrigin  = &apiError{status: 403, code: "cross_origin"}
	errCursorAhead  = &apiError{status: 409, code: "cursor_ahead"}
	errClockAhead   = &apiError{status: 409, code: "clock_ahead"}
	errSpaceTaken   = &apiError{status: 409, code: "space_taken"}
	errTooLarge     = &apiError{status: 413, code: "too_large"}
	errSlowDown     = &apiError{status: 429, code: "slow_down"}
)

func (s *server) handleSync(w http.ResponseWriter, r *http.Request) {
	t, err := s.authenticate(r)
	if err != nil {
		s.fail(w, err)
		return
	}
	var req syncRequest
	if err := readJSON(w, r, &req); err != nil {
		s.fail(w, err)
		return
	}
	if err := req.check(); err != nil {
		s.fail(w, err)
		return
	}
	res, changed, err := s.sync(r.Context(), t.person, &req)
	if err != nil {
		s.fail(w, err)
		return
	}
	if changed {
		s.hub.notify()
	}
	if t.client == "web" {
		setCookie(w, t.token)
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *server) handleSpaces(w http.ResponseWriter, r *http.Request) {
	t, err := s.authenticate(r)
	if err != nil {
		s.fail(w, err)
		return
	}
	var req struct {
		ID string `json:"id"`
	}
	if err := readJSON(w, r, &req); err != nil {
		s.fail(w, err)
		return
	}
	if !spacePattern.MatchString(req.ID) {
		s.fail(w, errBadRequest)
		return
	}
	if err := addSpace(r.Context(), s.db, t.person, req.ID); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"id": req.ID})
}

func readJSON(w http.ResponseWriter, r *http.Request, into any) error {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return errTooLarge
	}
	if err != nil || json.Unmarshal(body, into) != nil {
		return errBadRequest
	}
	return nil
}

func (req *syncRequest) check() error {
	if req.Protocol == nil {
		return errBadRequest
	}
	if *req.Protocol != 1 {
		return errProtocol
	}
	if req.Push == nil || req.Cursors == nil {
		return errBadRequest
	}
	if len(*req.Push) > maxPush {
		return errTooLarge
	}
	for _, c := range *req.Push {
		if c.Value == nil || len(*c.Value) > maxValue || !spacePattern.MatchString(c.Space) ||
			!namePattern.MatchString(c.Record) || !namePattern.MatchString(c.Field) || !hlcPattern.MatchString(c.HLC) {
			return errBadRequest
		}
	}
	for id, seq := range req.Cursors {
		if seq < 0 || !spacePattern.MatchString(id) {
			return errBadRequest
		}
	}
	return nil
}

func (s *server) sync(ctx context.Context, person string, req *syncRequest) (*syncResponse, bool, error) {
	res := &syncResponse{Cells: []cell{}, Cursors: map[string]int64{}}
	changed := false
	err := inTx(ctx, s.db, func(tx *sql.Tx) error {
		res.ServerTime = s.now()
		var seq int64
		if err := tx.QueryRowContext(ctx, "SELECT database, seq FROM meta").Scan(&res.Database, &seq); err != nil {
			return err
		}
		if req.Database != nil && *req.Database != res.Database {
			return &apiError{status: 409, code: "database_changed", database: res.Database}
		}
		for _, cursor := range req.Cursors {
			if cursor > seq {
				return errCursorAhead
			}
		}
		for _, c := range *req.Push {
			if ms, _ := strconv.ParseInt(c.HLC[:13], 10, 64); ms > res.ServerTime+maxAheadMs {
				return errClockAhead
			}
		}
		var err error
		if res.Spaces, err = spacesOf(ctx, tx, person); err != nil {
			return err
		}
		writable := map[string]bool{}
		for _, sp := range res.Spaces {
			if sp.Access == "write" {
				writable[sp.ID] = true
				res.Cursors[sp.ID] = req.Cursors[sp.ID]
			}
		}
		for _, c := range *req.Push {
			if !writable[c.Space] {
				continue
			}
			won, err := merge(ctx, tx, c, seq+1)
			if err != nil {
				return err
			}
			if won {
				seq++
				changed = true
			}
		}
		if changed {
			if _, err := tx.ExecContext(ctx, "UPDATE meta SET seq = ?", seq); err != nil {
				return err
			}
		}
		return pull(ctx, tx, res)
	})
	return res, changed && err == nil, err
}

// merge stores the cell under seq if it wins.
func merge(ctx context.Context, tx *sql.Tx, c pushedCell, seq int64) (bool, error) {
	var value, hlc string
	err := tx.QueryRowContext(ctx, "SELECT value, hlc FROM cells WHERE space = ? AND record = ? AND field = ?",
		c.Space, c.Record, c.Field).Scan(&value, &hlc)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	if err == nil && (c.HLC < hlc || (c.HLC == hlc && *c.Value <= value)) {
		return false, nil
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO cells VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (space, record, field) DO UPDATE SET value = excluded.value, hlc = excluded.hlc, seq = excluded.seq`,
		c.Space, c.Record, c.Field, *c.Value, c.HLC, seq)
	return true, err
}

// pull adds a page of cells after res.Cursors and advances them.
func pull(ctx context.Context, tx *sql.Tx, res *syncResponse) error {
	var where []string
	var args []any
	for id, cursor := range res.Cursors {
		where = append(where, "(space = ? AND seq > ?)")
		args = append(args, id, cursor)
	}
	if len(where) == 0 {
		return nil
	}
	rows, err := tx.QueryContext(ctx, "SELECT space, record, field, value, hlc, seq FROM cells WHERE "+
		strings.Join(where, " OR ")+" ORDER BY seq LIMIT ?", append(args, maxPage+1)...)
	if err != nil {
		return err
	}
	defer rows.Close()
	size := 0
	for rows.Next() {
		if len(res.Cells) == maxPage || size > maxBody {
			res.More = true
			break
		}
		var c cell
		if err := rows.Scan(&c.Space, &c.Record, &c.Field, &c.Value, &c.HLC, &c.Seq); err != nil {
			return err
		}
		size += len(c.Value)
		res.Cells = append(res.Cells, c)
		res.Cursors[c.Space] = c.Seq
	}
	return rows.Err()
}
