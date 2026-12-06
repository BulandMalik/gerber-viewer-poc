package main

import (
	"bytes"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
)

// Kind is what a stored file was recognised as, from its contents.
type Kind string

const (
	KindGerber Kind = "gerber"
	KindDrill  Kind = "drill"
)

// Gerber and Excellon extensions used by common CAD tools (KiCad, Altium, Eagle, OrCAD, Allegro, DipTrace).
var allowedExt = map[string]bool{
	// generic Gerber
	".gbr": true, ".ger": true, ".pho": true, ".art": true, ".gbx": true,
	// Protel/Altium/KiCad style layer extensions
	".gtl": true, ".gbl": true, ".gts": true, ".gbs": true, ".gto": true, ".gbo": true,
	".gtp": true, ".gbp": true, ".gko": true, ".gml": true, ".gm": true,
	// Eagle
	".cmp": true, ".sol": true, ".stc": true, ".sts": true, ".plc": true, ".pls": true,
	".crc": true, ".crs": true, ".dim": true,
	// drill (Excellon)
	".drl": true, ".xln": true, ".exc": true, ".drd": true, ".nc": true, ".txt": true, ".tap": true,
}

// Inner copper (.g1..g99), mechanical (.gm1..gm99) and Altium inner planes (.gp1..gp99).
var numberedExt = regexp.MustCompile(`^\.(g|gm|gp)\d{1,2}$`)

// IsAllowedName reports whether a (base) file name has a Gerber or drill extension.
func IsAllowedName(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	return allowedExt[ext] || numberedExt.MatchString(ext)
}

// IsZipName reports whether the file name is a zip archive.
func IsZipName(name string) bool {
	return strings.EqualFold(filepath.Ext(name), ".zip")
}

// SanitizeName reduces an uploaded or zip-entry name to a safe base name, or "" if it cannot be used.
// Zip entries may contain "../" or absolute paths (zip slip), so only the last path element is kept.
func SanitizeName(raw string) string {
	raw = strings.ReplaceAll(raw, "\\", "/")
	name := raw[strings.LastIndex(raw, "/")+1:]
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == ".." || strings.HasPrefix(name, ".") {
		return ""
	}
	if len(name) > 200 {
		return ""
	}
	for _, r := range name {
		if unicode.IsControl(r) || r == ':' || r == '"' || r == '<' || r == '>' || r == '|' || r == '?' || r == '*' {
			return ""
		}
	}
	return name
}

// DetectKind looks at the start of a file to decide whether it is Gerber or Excellon drill data.
// It returns "" for anything else (binary data, random text), which is rejected.
func DetectKind(head []byte) Kind {
	if bytes.IndexByte(head, 0) >= 0 {
		return "" // binary
	}
	s := string(head)
	// Excellon: header starts with M48, or common drill-only commands.
	if strings.Contains(s, "M48") || (strings.Contains(s, "T01") && strings.Contains(s, "M30")) {
		return KindDrill
	}
	// Gerber RS-274X / X2: format spec, unit mode, aperture definitions or X2 attributes.
	if strings.Contains(s, "%FS") || strings.Contains(s, "%MO") || strings.Contains(s, "%ADD") || strings.Contains(s, "%TF.") {
		return KindGerber
	}
	return ""
}
