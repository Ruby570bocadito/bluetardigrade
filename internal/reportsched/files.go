package reportsched

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/Ruby570bocadito/bluetardigrade/internal/notify"
	"github.com/Ruby570bocadito/bluetardigrade/internal/report"
)

// AuditFile is the append-only log of every scheduled run, next to the
// reports it names.
const AuditFile = "reports-audit.jsonl"

// MaxListed bounds one listing: the newest files first, the rest left
// for a retention policy rather than hashed on every request.
const MaxListed = 500

// maxAuditBytes bounds how much of the audit log a listing reads — its
// newest part: one line per run is a few hundred bytes, so this is
// decades of daily reports. A variable so the tests can shrink it.
var maxAuditBytes int64 = 16 << 20

// maxReportBytes bounds a report file the API reads back; the scheduler
// writes a few kilobytes.
const maxReportBytes = 8 << 20

// nameRe is the only shape of a file the scheduler writes.
var nameRe = regexp.MustCompile(`^executive-[0-9]{8}-[0-9]{4}\.(md|json)$`)

// ValidName reports whether name has the shape of a scheduler file.
func ValidName(name string) bool { return nameRe.MatchString(name) }

// FileRecord is one written file as the audit log records it.
type FileRecord struct {
	Name   string `json:"name"`
	SHA256 string `json:"sha256"`
	Bytes  int64  `json:"bytes"`
}

// AuditEntry is one line of the audit log: a run, what it wrote and who
// it notified. Error is set when the run did not complete; the files it
// still wrote are listed.
type AuditEntry struct {
	TS       time.Time       `json:"ts"`      // when the run happened (UTC)
	Kind     string          `json:"kind"`    // executive
	Due      time.Time       `json:"due"`     // the scheduled time it ran for
	Window   report.Window   `json:"window"`  // the period the report covers
	Trigger  string          `json:"trigger"` // schedule
	Files    []FileRecord    `json:"files"`
	Notified []notify.Result `json:"notified"`
	Error    string          `json:"error,omitempty"`
}

// ErrUnknown is a name the scheduler did not write (or whose file is
// gone): the API answers 404.
var ErrUnknown = errors.New("reportsched: no scheduled report by that name")

// ErrAltered is a file whose bytes no longer match the hash recorded
// when it was written.
var ErrAltered = errors.New("reportsched: the file no longer matches the hash recorded when it was written")

// writeFile installs data as dir/name in one rename, mode 0600, and
// refuses to replace a file that is already there.
func writeFile(dir, name string, data []byte) (FileRecord, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return FileRecord{}, fmt.Errorf("report directory: %w", err)
	}
	path := filepath.Join(dir, name)
	if _, err := os.Lstat(path); err == nil {
		return FileRecord{}, fmt.Errorf("%s already exists; it is not overwritten", name)
	} else if !errors.Is(err, fs.ErrNotExist) {
		return FileRecord{}, fmt.Errorf("%s: %w", name, err)
	}
	tmp, err := os.CreateTemp(dir, ".report-*")
	if err != nil {
		return FileRecord{}, fmt.Errorf("temporary file: %w", err)
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName) // no-op after the rename
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return FileRecord{}, fmt.Errorf("permissions of %s: %w", name, err)
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return FileRecord{}, fmt.Errorf("writing %s: %w", name, err)
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return FileRecord{}, fmt.Errorf("flushing %s: %w", name, err)
	}
	if err := tmp.Close(); err != nil {
		return FileRecord{}, fmt.Errorf("closing %s: %w", name, err)
	}
	if err := os.Rename(tmpName, path); err != nil {
		return FileRecord{}, fmt.Errorf("installing %s: %w", name, err)
	}
	sum := sha256.Sum256(data)
	return FileRecord{Name: name, SHA256: hex.EncodeToString(sum[:]), Bytes: int64(len(data))}, nil
}

// appendAudit adds one line to the audit log, flushed before it returns.
func appendAudit(dir string, e AuditEntry) error {
	line, err := json.Marshal(e)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Join(dir, AuditFile), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

// written reads the audit log into the files it records, by name (a
// later record of a name wins). A missing log is no files; a line that
// does not parse is skipped, never trusted. A log past maxAuditBytes is
// read from its newest part on, starting at a line boundary.
func written(dir string) (map[string]writtenFile, error) {
	out := map[string]writtenFile{}
	f, err := os.Open(filepath.Join(dir, AuditFile))
	if errors.Is(err, fs.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	r := bufio.NewReader(io.LimitReader(f, maxAuditBytes))
	if info.Size() > maxAuditBytes {
		if _, err := f.Seek(info.Size()-maxAuditBytes, io.SeekStart); err != nil {
			return nil, err
		}
		r = bufio.NewReader(io.LimitReader(f, maxAuditBytes))
		if _, err := r.ReadBytes('\n'); err != nil {
			return out, nil // no line boundary in the tail: nothing to trust
		}
	}
	for {
		line, err := r.ReadBytes('\n')
		var e AuditEntry
		if len(bytes.TrimSpace(line)) > 0 && json.Unmarshal(bytes.TrimSpace(line), &e) == nil {
			for _, rec := range e.Files {
				if ValidName(rec.Name) {
					out[rec.Name] = writtenFile{FileRecord: rec, created: e.TS, kind: e.Kind}
				}
			}
		}
		if errors.Is(err, io.EOF) {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
	}
}

type writtenFile struct {
	FileRecord
	created time.Time
	kind    string
}

// FileInfo is one scheduled report as the API lists it.
type FileInfo struct {
	Name    string `json:"name"`
	Kind    string `json:"kind"`    // executive
	Created string `json:"created"` // RFC 3339: when the scheduler wrote it
	Bytes   int64  `json:"bytes"`   // size on disk now
	SHA256  string `json:"sha256"`  // of the bytes on disk now
	// Intact is false when those bytes no longer match the hash recorded
	// when the file was written; the API refuses to serve such a file.
	Intact bool `json:"intact"`
}

// List returns the scheduled reports of dir that are still there,
// newest first, at most max of them; truncated says there were more. A
// file is listed only when the audit log records the scheduler writing
// it, and its hash is computed from the bytes on disk.
func List(dir string, max int) (files []FileInfo, truncated bool, err error) {
	files = []FileInfo{}
	if dir == "" {
		return files, false, nil
	}
	recs, err := written(dir)
	if err != nil {
		return files, false, err
	}
	all := make([]writtenFile, 0, len(recs))
	for _, w := range recs {
		all = append(all, w)
	}
	sort.Slice(all, func(i, j int) bool {
		if !all[i].created.Equal(all[j].created) {
			return all[i].created.After(all[j].created)
		}
		return all[i].Name > all[j].Name
	})
	for _, w := range all {
		data, err := readRegular(dir, w.Name)
		if errors.Is(err, ErrUnknown) {
			continue // removed (or replaced by something that is not a file)
		}
		if err != nil {
			return files, false, err
		}
		if len(files) == max {
			return files, true, nil
		}
		sum := sha256.Sum256(data)
		hexSum := hex.EncodeToString(sum[:])
		files = append(files, FileInfo{
			Name: w.Name, Kind: w.kind, Created: w.created.UTC().Format(time.RFC3339Nano),
			Bytes: int64(len(data)), SHA256: hexSum, Intact: hexSum == w.SHA256,
		})
	}
	return files, false, nil
}

// Open returns the bytes of a scheduled report and their sha256. Names
// the scheduler did not write, or whose file is gone, are ErrUnknown;
// bytes that no longer match the recorded hash are ErrAltered.
func Open(dir, name string) (data []byte, sum string, err error) {
	if dir == "" || !ValidName(name) {
		return nil, "", ErrUnknown
	}
	recs, err := written(dir)
	if err != nil {
		return nil, "", err
	}
	rec, ok := recs[name]
	if !ok {
		return nil, "", ErrUnknown
	}
	data, err = readRegular(dir, name)
	if err != nil {
		return nil, "", err
	}
	digest := sha256.Sum256(data)
	sum = hex.EncodeToString(digest[:])
	if sum != rec.SHA256 {
		return nil, sum, ErrAltered
	}
	return data, sum, nil
}

// readRegular reads dir/name when it is a regular file inside dir:
// anything else — a link, a directory, a path that escapes — is
// ErrUnknown, like a name that does not exist.
func readRegular(dir, name string) ([]byte, error) {
	if !ValidName(name) {
		return nil, ErrUnknown
	}
	path := filepath.Join(dir, name)
	if filepath.Dir(path) != filepath.Clean(dir) || strings.ContainsAny(name, `/\`) {
		return nil, ErrUnknown
	}
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, ErrUnknown
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, ErrUnknown
	}
	if info.Size() > maxReportBytes {
		return nil, fmt.Errorf("reportsched: %s is %d bytes, above the %d MiB a scheduled report can be", name, info.Size(), maxReportBytes>>20)
	}
	return os.ReadFile(path)
}
