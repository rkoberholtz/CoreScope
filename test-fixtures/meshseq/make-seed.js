#!/usr/bin/env node
/* Writes test-fixtures/meshseq/e2e-seed.sql: GRP_TXT messages in #meshseq-e2e
 * for tests/e2e/test-meshseq-e2e.js, from meshseq's own test vectors. Stored
 * as the ingestor stores a decrypted channel message; hash =
 * ComputeContentHash(raw_hex) (SHA-256 of the payload type byte + payload);
 * ids are out-of-band negatives (-10002xx), apart from other seeds.
 * Run: node test-fixtures/meshseq/make-seed.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HERE = __dirname;
const V = JSON.parse(fs.readFileSync(path.join(HERE, 'test-vectors.json'), 'utf8')).vectors;
const byName = (n) => V.find((v) => v.name === n);
const SQ1 = require(path.join(HERE, '..', '..', 'public', 'vendor', 'meshseq-76d44561', 'sq1-player.js'));
const CHANNEL = '#meshseq-e2e';

const MESSAGES = [
  ['Dave', 'plain text next to the tunes'],
  ['Eve', byName('demo: ringtone').text],
  ['Frank', byName('demo: traveler').text],
  // Detected, but the bytes are cut off: must stay text.
  ['Grace', 'sq1:' + SQ1.b91encode(Uint8Array.from(Buffer.from(byName('reject: cut off').hex, 'hex')))],
  ['Heidi', byName('loop flag').text],
  // meshseq 0.9: a tune with a message (extension 7), and one with a chord group (extension 6).
  ['Kim', byName('extension 7: message').text],
  ['Liam', byName('extension 6: voice groups').text],
  // The same tune as Eve's in another message: its own player (play, Loop, Text).
  ['Nina', byName('demo: ringtone').text],
  // Tunes inside other text: a reply prefix, then text on both sides.
  ['Ivan', '@Eve listen: ' + byName('demo: special effect').text],
  ['Judy', 'party line ' + byName('demo: party line').text + ' enjoy!'],
  // meshseq 0.11: punctuation typed straight after a tune comes off it and stays text.
  ['Mia', 'tiptoe for you: ' + byName('demo: tiptoe').text + '!'],
];

const sq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const lines = [
  '-- meshseq E2E seed (tests/e2e/test-meshseq-e2e.js), written by make-seed.js:',
  '-- GRP_TXT messages in ' + CHANNEL + ': plain text, the ringtone and traveler demos,',
  '-- a cut-off sq1 that must stay text, the loop-flag vector, a tune with a message,',
  '-- one with a chord group, Eve\'s tune again from Nina, and three tunes',
  '-- inside other text (one after a reply prefix, one with a "!" straight after it).',
  '-- Apply after migration: sqlite3 <db> < test-fixtures/meshseq/e2e-seed.sql',
];
MESSAGES.forEach(([sender, body], i) => {
  const id = -1000201 - i;
  const payload = Buffer.from('meshseq-e2e' + id, 'ascii');
  const raw = Buffer.concat([Buffer.from([0x15, 0x00]), payload]).toString('hex');
  const hash = crypto.createHash('sha256').update(Buffer.concat([Buffer.from([5]), payload])).digest('hex').slice(0, 16);
  const ago = "'-" + (10 * (MESSAGES.length - i)) + " seconds'";
  const decoded = JSON.stringify({ type: 'CHAN', channel: CHANNEL, decryptionStatus: 'decrypted', text: sender + ': ' + body, sender });
  lines.push('INSERT INTO transmissions(id,raw_hex,hash,first_seen,route_type,payload_type,payload_version,decoded_json,channel_hash,last_seen)');
  lines.push(`  VALUES (${id},${sq(raw)},${sq(hash)},strftime('%Y-%m-%dT%H:%M:%SZ','now',${ago}),1,5,0,${sq(decoded)},${sq(CHANNEL)},CAST(strftime('%s','now',${ago}) AS INTEGER));`);
  lines.push('INSERT INTO observations(transmission_id,observer_idx,direction,snr,rssi,score,path_json,timestamp,resolved_path,raw_hex)');
  lines.push(`  VALUES (${id},1,'rx',6.5,-91,0,'[]',CAST(strftime('%s','now',${ago}) AS INTEGER),'[]',${sq(raw)});`);
});
fs.writeFileSync(path.join(HERE, 'e2e-seed.sql'), lines.join('\n') + '\n');
console.log('wrote e2e-seed.sql: ' + MESSAGES.length + ' messages');
