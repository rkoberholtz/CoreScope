package main

import (
	"testing"
	"time"
)

// meshseq tunes sent as channel data are GRP_DATA rows of data type 0x0180
// that the ingestor gives a channel_hash and a "Sender: sq1:…" text (ingestor
// meshseq_datagram.go). They must list with the channel's messages like the
// pictures in channel_message_mcoimg_test.go, from the DB and the store.

const meshseqTuneText = `sq1:#fKAyc7W0pXd1Em&+"uJPY"`

func seedChannelMeshseqTune(t *testing.T, db *DB) *DB {
	t.Helper()
	db = seedChannelMcoImages(t, db)
	ts := time.Now().UTC()
	res, err := db.conn.Exec(`INSERT INTO transmissions (raw_hex, hash, first_seen, route_type, payload_type, decoded_json, channel_hash)
		VALUES ('1900AA04', 'eeeeeeeeeeeeee04', ?, 1, 6, ?, '#pics')`, ts.Format(time.RFC3339),
		`{"type":"GRP_DATA","channel":"#pics","decryptionStatus":"decrypted","dataType":384,"dataLen":30,"decryptedBlob":"03457665","text":"Eve: `+
			`sq1:#fKAyc7W0pXd1Em&+\"uJPY\"","sender":"Eve"}`)
	if err != nil {
		t.Fatal(err)
	}
	txID, _ := res.LastInsertId()
	obsSQL := `INSERT INTO observations (transmission_id, observer_idx, snr, rssi, path_json, timestamp) VALUES (?, 1, 9.5, -90, '[]', ?)`
	if !db.isV3 {
		obsSQL = `INSERT INTO observations (transmission_id, observer_id, observer_name, snr, rssi, path_json, timestamp) VALUES (?, 'obs1', 'Observer One', 9.5, -90, '[]', ?)`
	}
	if _, err := db.conn.Exec(obsSQL, txID, ts.Unix()); err != nil {
		t.Fatal(err)
	}
	return db
}

func assertChannelMeshseqTune(t *testing.T, messages []map[string]interface{}, total int) {
	t.Helper()
	if len(messages) != 3 || total != 3 {
		t.Fatalf("got %d messages (total %d), want text, picture and tune: %v", len(messages), total, messages)
	}
	last := messages[len(messages)-1] // the newest
	if last["packetHash"] != "eeeeeeeeeeeeee04" || last["sender"] != "Eve" || last["text"] != meshseqTuneText {
		t.Errorf("tune: %v", last)
	}
}

func TestDBGetChannelMessagesIncludesMeshseqTunes(t *testing.T) {
	db := seedChannelMeshseqTune(t, setupTestDB(t))
	defer db.Close()
	messages, total, err := db.GetChannelMessages("#pics", 100, 0)
	if err != nil {
		t.Fatal(err)
	}
	assertChannelMeshseqTune(t, messages, total)
}

func TestStoreGetChannelMessagesIncludesMeshseqTunes(t *testing.T) {
	db := seedChannelMeshseqTune(t, setupTestDB(t))
	defer db.Close()
	store := NewPacketStore(db, nil)
	if err := store.Load(); err != nil {
		t.Fatalf("store.Load: %v", err)
	}
	messages, total := store.GetChannelMessages("#pics", 100, 0)
	assertChannelMeshseqTune(t, messages, total)
}
