package main

// meshseq tunes sent as channel data (GRP_DATA) instead of text.
//
// meshseq (github.com/gurton-thego/meshseq, sq1 codec revision 4) can send a
// tune as a GRP_DATA datagram of data type 0x0180. Its decrypted blob is the
// envelope MCO Advanced uses (SQ1.wrapDatagram / unwrapDatagram in
// public/vendor/meshseq-*/sq1-player.js):
//
//	nameLen (varuint, 1 or 2 bytes) | name (UTF-8, at most 64 bytes) |
//	format byte 0x44 (0x40 | revision) | send time (uint32 LE) | sq1 payload
//
// and the payload is byte-for-byte the basE91-decoded form of a text tune:
//
//	data_type 0x0180, format 0x4R, payload  ->  "sq1:" + Base91(payload)
//
// Converting here (as mcoimg.go does for pictures) stores a datagram tune
// with the same text/sender a chat tune has, so the channel API, the live
// feed and the frontend player (public/meshseq.js) need no second path.

import (
	"context"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	meshseqDatagramType    = 0x0180 // SQ1.DATAGRAM_TYPE
	meshseqFormatTag       = 0x4    // format byte's high nibble: sq1
	meshseqNameMaxBytes    = 64     // SQ1 NAME_MAX_BYTES
	meshseqNameMaxRunes    = 32     // SQ1 NAME_MAX (cleanName)
	meshseqNameLenMaxBytes = 2      // the varuint is one or two bytes
	meshseqTimeBytes       = 4
)

// meshseqBackfillName is the async migration that converts tunes stored
// before this file existed (db.go).
const meshseqBackfillName = "grp_data_meshseq_text_v1"

// backfillMeshseqText gives stored GRP_DATA tunes the channel text new ones
// get at decode (backfillGrpDataText, mcoimg.go).
func (s *Store) backfillMeshseqText(ctx context.Context) error {
	return s.backfillGrpDataText(ctx, meshseqBackfillName, meshseqDatagramType)
}

// meshseqText converts a decrypted GRP_DATA blob into the sender name and
// the equivalent text message ("sq1:…"). ok is false for any other data type,
// another app's format byte, or an envelope SQ1.unwrapDatagram would reject.
func meshseqText(dataType int, blob []byte) (sender, text string, ok bool) {
	if dataType != meshseqDatagramType {
		return "", "", false
	}
	nameLen, n, ok := readLEB128(blob, meshseqNameLenMaxBytes)
	if !ok || (n == 2 && blob[1] == 0) || nameLen > meshseqNameMaxBytes {
		return "", "", false
	}
	at := n + int(nameLen) // the format byte
	if at+1+meshseqTimeBytes >= len(blob) {
		return "", "", false // cut off: no payload
	}
	name := blob[n:at]
	format := blob[at]
	payload := blob[at+1+meshseqTimeBytes:]
	if format>>4 != meshseqFormatTag || payload[0]>>4 != format&0x0F {
		return "", "", false
	}
	return meshseqCleanName(decodeUTF8Like(name)), "sq1:" + base91Encode(payload), true
}

// meshseqCleanName is SQ1.cleanName: bytes that aren't UTF-8 read as U+FFFD
// as the player's TextDecoder reads them (decodeUTF8Like), line breaks become spaces, control and
// bidi characters are dropped, runs of spaces collapse, and the name is cut
// to 32 characters.
func meshseqCleanName(s string) string {
	var b strings.Builder
	for _, r := range s { // s is valid UTF-8 (decodeUTF8Like)
		switch {
		case r == 0x09 || r == 0x0a || r == 0x0b || r == 0x0c || r == 0x0d || r == 0x2028 || r == 0x2029:
			b.WriteByte(' ')
		case r <= 0x1f || (r >= 0x7f && r <= 0x9f) || r == 0x061c || r == 0x200e || r == 0x200f ||
			(r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) || r == 0xfeff:
		default:
			b.WriteRune(r)
		}
	}
	out := strings.TrimSpace(strings.Join(strings.FieldsFunc(b.String(), func(r rune) bool { return r == ' ' }), " "))
	if utf8.RuneCountInString(out) > meshseqNameMaxRunes {
		out = string([]rune(out)[:meshseqNameMaxRunes])
	}
	return strings.TrimRightFunc(out, unicode.IsSpace)
}

// decodeUTF8Like decodes b as the WHATWG TextDecoder the player uses does:
// each maximal part of an invalid sequence (a lead byte and the continuation
// bytes that could still follow it) becomes one U+FFFD. Go's own conversions
// differ: range gives one per byte, strings.ToValidUTF8 one per run.
func decodeUTF8Like(b []byte) string {
	var sb strings.Builder
	for i := 0; i < len(b); {
		r, size := utf8.DecodeRune(b[i:])
		if r != utf8.RuneError || size > 1 {
			sb.WriteRune(r)
			i += size
			continue
		}
		sb.WriteRune(utf8.RuneError)
		i += utf8MaximalSubpart(b[i:])
	}
	return sb.String()
}

// utf8MaximalSubpart is how many bytes of an invalid sequence at the start of
// b one U+FFFD stands for (Unicode's "maximal subpart"): at least 1.
func utf8MaximalSubpart(b []byte) int {
	c := b[0]
	var need int
	lo, hi := byte(0x80), byte(0xbf) // the second byte's range
	switch {
	case c >= 0xc2 && c <= 0xdf:
		need = 1
	case c >= 0xe0 && c <= 0xef:
		need = 2
		if c == 0xe0 {
			lo = 0xa0
		} else if c == 0xed {
			hi = 0x9f
		}
	case c >= 0xf0 && c <= 0xf4:
		need = 3
		if c == 0xf0 {
			lo = 0x90
		} else if c == 0xf4 {
			hi = 0x8f
		}
	default:
		return 1
	}
	n := 1
	for k := 0; k < need && n < len(b); k++ {
		x := b[n]
		if k == 0 && (x < lo || x > hi) || k > 0 && (x < 0x80 || x > 0xbf) {
			break
		}
		n++
	}
	return n
}
