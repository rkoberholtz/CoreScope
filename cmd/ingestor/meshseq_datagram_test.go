package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
)

// Blobs and the reference player's reading of each
// (test-fixtures/meshseq/make-datagrams.js, SQ1.unwrapDatagram).
type meshseqDatagramCase struct {
	Name    string `json:"name"`
	BlobHex string `json:"blobHex"`
	OK      bool   `json:"ok"`
	Sender  string `json:"sender"`
	Text    string `json:"text"`
	Why     string `json:"why"`
}

func loadMeshseqDatagrams(t *testing.T) []meshseqDatagramCase {
	t.Helper()
	raw, err := os.ReadFile("../../test-fixtures/meshseq/datagrams.json")
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Cases []meshseqDatagramCase `json:"cases"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Cases) < 20 {
		t.Fatalf("datagrams.json: %d cases", len(f.Cases))
	}
	return f.Cases
}

func (c meshseqDatagramCase) blob(t *testing.T) []byte {
	t.Helper()
	b, err := hex.DecodeString(c.BlobHex)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// firstGoodDatagram is a tune the player reads, from Eve.
func firstGoodDatagram(t *testing.T) meshseqDatagramCase {
	t.Helper()
	for _, c := range loadMeshseqDatagrams(t) {
		if c.OK && c.Sender == "Eve" {
			return c
		}
	}
	t.Fatal("no good datagram from Eve in datagrams.json")
	return meshseqDatagramCase{}
}

func TestMeshseqTextMatchesPlayer(t *testing.T) {
	ok, refused := 0, 0
	for _, c := range loadMeshseqDatagrams(t) {
		sender, text, got := meshseqText(meshseqDatagramType, c.blob(t))
		if got != c.OK {
			t.Errorf("%s: ok=%v, the player says %v (%s)", c.Name, got, c.OK, c.Why)
			continue
		}
		if !got {
			refused++
			continue
		}
		ok++
		if sender != c.Sender || text != c.Text {
			t.Errorf("%s: got %q %q, want %q %q", c.Name, sender, text, c.Sender, c.Text)
		}
	}
	if ok == 0 || refused == 0 {
		t.Fatalf("ok=%d refused=%d: the fixtures should have both", ok, refused)
	}
}

func TestMeshseqTextOnlyForItsDataType(t *testing.T) {
	blob := firstGoodDatagram(t).blob(t)
	for _, dt := range []int{mcoImageAppDataType, mcoImageLegacyDataType, 0x0181, 0xFFFF} {
		if _, _, ok := meshseqText(dt, blob); ok {
			t.Errorf("data type 0x%04x converted", dt)
		}
	}
	// A tune is not a picture, and a picture is not a tune.
	if _, _, ok := mcoImageText(mcoImageAppDataType, blob); ok {
		t.Error("mcoImageText took a meshseq envelope")
	}
}

// A received GRP_DATA tune decodes, and is stored, like a channel message:
// text "Sender: sq1:…", its sender, and the channel's channel_hash.
func TestDecodeMeshseqDatagram(t *testing.T) {
	c := firstGoodDatagram(t)
	raw := grpDataPacketHex(t, mcoTestKey, meshseqDatagramType, c.blob(t))
	decoded, err := DecodePacket(raw, map[string]string{"public": mcoTestKey}, false)
	if err != nil {
		t.Fatal(err)
	}
	p := decoded.Payload
	if p.Type != "GRP_DATA" || p.Sender != "Eve" || p.Text != "Eve: "+c.Text {
		t.Fatalf("type=%q sender=%q text=%q", p.Type, p.Sender, p.Text)
	}
	if p.DecryptedBlob != c.BlobHex || p.DataType == nil || *p.DataType != meshseqDatagramType {
		t.Errorf("GRP_DATA fields lost: blob=%q dataType=%v", p.DecryptedBlob, p.DataType)
	}
	pd := BuildPacketData(&MQTTPacketMessage{Raw: raw}, decoded, "obs1", "SJC", nil)
	if pd.ChannelHash != "Public" {
		t.Errorf("channel_hash=%q, want Public", pd.ChannelHash)
	}
}

// One the player refuses stays a plain GRP_DATA: no text, no channel.
func TestDecodeRefusedMeshseqDatagram(t *testing.T) {
	for _, c := range loadMeshseqDatagrams(t) {
		if c.OK || len(c.BlobHex) == 0 {
			continue
		}
		raw := grpDataPacketHex(t, mcoTestKey, meshseqDatagramType, c.blob(t))
		decoded, err := DecodePacket(raw, map[string]string{"public": mcoTestKey}, false)
		if err != nil {
			t.Fatal(err)
		}
		if decoded.Payload.Text != "" || decoded.Payload.Sender != "" {
			t.Errorf("%s: text=%q sender=%q", c.Name, decoded.Payload.Text, decoded.Payload.Sender)
		}
		if pd := BuildPacketData(&MQTTPacketMessage{Raw: raw}, decoded, "obs1", "SJC", nil); pd.ChannelHash != "" {
			t.Errorf("%s: channel_hash=%q", c.Name, pd.ChannelHash)
		}
	}
}

func TestBackfillMeshseqText(t *testing.T) {
	s := newTestStore(t)
	c := firstGoodDatagram(t)
	tuneHash := insertPreMcoImageRow(t, s, meshseqDatagramType, c.blob(t))
	otherHash := insertPreMcoImageRow(t, s, meshseqDatagramType, mcoEnvelope("Carol", []byte{0x13, 1, 2, 3, 4, 0x40}))
	v3 := loadMcoFixtures(t, "v3-js-decoder-fixtures.json").Fixtures[0]
	pictureHash := insertPreMcoImageRow(t, s, mcoImageAppDataType, mcoEnvelope("Alice", mustB64(t, v3.AppPayloadBase64)))
	beforeOther, beforePicture := readTx(t, s.db, otherHash), readTx(t, s.db, pictureHash)

	if err := s.backfillMeshseqText(context.Background()); err != nil {
		t.Fatal(err)
	}

	got := readTx(t, s.db, tuneHash)
	if !got.channelHash.Valid || got.channelHash.String != "Public" {
		t.Errorf("channel_hash=%v, want Public", got.channelHash)
	}
	var p Payload
	if err := json.Unmarshal([]byte(got.decoded), &p); err != nil {
		t.Fatal(err)
	}
	if p.Sender != "Eve" || p.Text != "Eve: "+c.Text || p.Channel != "Public" || p.DecryptedBlob != c.BlobHex {
		t.Errorf("sender=%q text=%q channel=%q blob=%q", p.Sender, p.Text, p.Channel, p.DecryptedBlob)
	}
	if after := readTx(t, s.db, otherHash); after != beforeOther {
		t.Errorf("non-sq1 0x0180 row changed: %+v -> %+v", beforeOther, after)
	}
	// Pictures are the picture backfill's: this one reads only 0x0180 rows.
	if after := readTx(t, s.db, pictureHash); after != beforePicture {
		t.Errorf("picture row changed: %+v -> %+v", beforePicture, after)
	}

	// The running server hears of the rewritten row, and of it only.
	if feed := rewriteFeedHashes(t, s); len(feed) != 1 || feed[0] != tuneHash {
		t.Errorf("tx_rewrite_feed: %v, want only the tune %s", feed, tuneHash)
	}

	// Idempotent: a second run leaves the converted row as it is.
	if err := s.backfillMeshseqText(context.Background()); err != nil {
		t.Fatal(err)
	}
	if again := readTx(t, s.db, tuneHash); again != got {
		t.Errorf("second run changed the row: %+v -> %+v", got, again)
	}
	if feed := rewriteFeedHashes(t, s); len(feed) != 1 {
		t.Errorf("second run added feed rows: %v", feed)
	}
}

// rewriteFeedHashes lists the transmissions tx_rewrite_feed names, in order.
func rewriteFeedHashes(t *testing.T, s *Store) []string {
	t.Helper()
	rows, err := s.db.Query(`SELECT t.hash FROM tx_rewrite_feed f JOIN transmissions t ON t.id = f.tx_id ORDER BY f.id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var h string
		if err := rows.Scan(&h); err != nil {
			t.Fatal(err)
		}
		out = append(out, h)
	}
	return out
}

func TestBackfillMeshseqTextScheduledAtBoot(t *testing.T) {
	s := newTestStore(t)
	status, err := s.AsyncMigrationStatus(meshseqBackfillName)
	if err != nil || status != "done" {
		t.Fatalf("status=%q err=%v, want done", status, err)
	}
}

// test-fixtures/meshseq/datagram-seed.sql, the E2E seed of
// tests/e2e/test-meshseq-datagram-e2e.js, is what this ingestor stores for
// GRP_DATA tunes received on #meshseq-dg (real packets, decoded here), next to
// a plain text message. Regenerate: MESHSEQ_WRITE_SEED=1 go test -run Seed .
const meshseqSeedPath = "../../test-fixtures/meshseq/datagram-seed.sql"

func TestMeshseqDatagramSeed(t *testing.T) {
	const channel = "#meshseq-dg"
	sum := sha256.Sum256([]byte(channel))
	key := hex.EncodeToString(sum[:16]) // a hashtag channel's key
	hb, ok := channelKeyHashByte(key)
	if !ok {
		t.Fatal("bad key")
	}
	cases := map[string]meshseqDatagramCase{}
	for _, c := range loadMeshseqDatagrams(t) {
		cases[c.Name] = c
	}
	// The player's envelope from Eve, re-sent under another name.
	from := func(caseName, name string) []byte {
		b := cases[caseName].blob(t)
		if len(b) == 0 || b[0] != 3 {
			t.Fatalf("%s: not a datagram from Eve", caseName)
		}
		return append(append([]byte{byte(len(name))}, name...), b[4:]...)
	}
	q := func(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

	lines := []string{
		"-- meshseq datagram E2E seed (tests/e2e/test-meshseq-datagram-e2e.js), written by",
		"-- TestMeshseqDatagramSeed (cmd/ingestor/meshseq_datagram_test.go) from real GRP_DATA",
		"-- packets on " + channel + " as the ingestor stores them: Dave's text message, tunes",
		"-- from Eve (ringtone) and Peggy (traveler), and Oscar's 0x0180 datagram in another",
		"-- app's format (no text, no channel). Apply after migration:",
		"--   sqlite3 <db> < test-fixtures/meshseq/datagram-seed.sql",
	}
	add := func(id int, ago int, raw, hash string, payloadType int, decoded, channelHash string) {
		at := fmt.Sprintf("'-%d seconds'", ago)
		ch := "NULL"
		if channelHash != "" {
			ch = q(channelHash)
		}
		lines = append(lines,
			"INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)",
			fmt.Sprintf("  VALUES (%d,%s,%s,strftime('%%Y-%%m-%%dT%%H:%%M:%%SZ','now',%s),1,%d,0,%s,%s,CAST(strftime('%%s','now',%s) AS INTEGER));",
				id, q(raw), q(hash), at, payloadType, q(decoded), ch, at),
			"INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)",
			fmt.Sprintf("  VALUES (%d,1,'rx',6.5,-91,0,'[]',CAST(strftime('%%s','now',%s) AS INTEGER),'[]',%s);", id, at, q(raw)))
	}
	add(-1000301, 40, "15006d6573687365712d64672d31", "6d73712d64672d31", 5,
		`{"type":"CHAN","channel":"`+channel+`","decryptionStatus":"decrypted","text":"Dave: plain text next to the datagram tunes","sender":"Dave"}`, channel)
	for i, d := range []struct{ name, caseName string }{
		{"Eve", "vector 35: demo: ringtone"},
		{"Peggy", "vector 37: demo: traveler"},
		{"Oscar", "another app (MCOimg 0x13)"},
	} {
		blob := cases[d.caseName].blob(t)
		if d.name != "Eve" {
			blob = from(d.caseName, d.name)
		}
		dt := meshseqDatagramType
		inner := append([]byte{byte(dt & 0xff), byte(dt >> 8), byte(len(blob))}, blob...)
		ctHex, macHex := buildChannelEncrypted(key, inner)
		raw := fmt.Sprintf("1900%02X", hb) + macHex + ctHex
		decoded, err := DecodePacket(raw, map[string]string{channel: key}, false)
		if err != nil {
			t.Fatal(err)
		}
		pd := BuildPacketData(&MQTTPacketMessage{Raw: raw}, decoded, "obs1", "SJC", nil)
		if want := d.name != "Oscar"; (pd.ChannelHash == channel) != want || (decoded.Payload.Sender == d.name) != want {
			t.Fatalf("%s: channel_hash=%q sender=%q", d.name, pd.ChannelHash, decoded.Payload.Sender)
		}
		add(-1000302-i, 30-10*i, raw, pd.Hash, PayloadGRP_DATA, PayloadJSON(&decoded.Payload), pd.ChannelHash)
	}
	want := strings.Join(lines, "\n") + "\n"

	if os.Getenv("MESHSEQ_WRITE_SEED") == "1" {
		if err := os.WriteFile(meshseqSeedPath, []byte(want), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	got, err := os.ReadFile(meshseqSeedPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != want {
		t.Fatalf("%s is out of date: MESHSEQ_WRITE_SEED=1 go test -run Seed .", meshseqSeedPath)
	}
}
