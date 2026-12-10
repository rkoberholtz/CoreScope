# Channels

The Channels page shows decrypted MeshCore channel messages — like a group chat viewer for your mesh.

[Screenshot: channels page with message list]

## What are channels?

MeshCore nodes can send messages on named channels (like `#LongFast` or `#test`). These are group messages broadcast through the mesh. Any observer that hears the packet captures it.

CoreScope can decrypt and display these messages if you provide the channel encryption key.

## How it works

1. Observers capture encrypted channel packets from the mesh
2. CoreScope matches the packet's channel hash to a known channel name
3. If a decryption key is configured, the message content is decrypted and displayed
4. Without a key, you'll see the packet metadata but not the message text

## Viewing messages

Select a channel from the list on the left. Messages appear in chronological order on the right.

Each message shows:
- **Sender** — node name or hash
- **Text** — decrypted message content
- **Observer** — which observer captured it
- **Time** — when it was received

The message list auto-scrolls to show new messages as they arrive via WebSocket.

## Tunes (meshseq)

[meshseq](https://github.com/gurton-thego/meshseq), by [gurton-thego](https://github.com/gurton-thego), fits a short piece of music into one channel message: `sq1:` followed by basE91 text, like `sq1:#fKAyc7W0pXd1Em&+"uJPY"`. CoreScope draws each tune in a message as a small player, whether the tune is the whole message or sits inside other text ("for the holidays: sq1:…"), which stays around it:

- **Play** plays it, and becomes **Stop** while it plays. Nothing plays until you click.
- **Loop** plays it again each time it ends. It starts on when the tune asks to loop. A tune shorter than a second never loops (its Loop button is greyed out), as meshseq has it.
- The line beside the buttons gives its length, tempo, voices and whether it has drums. A chord part (several voices the tune marks as one) counts as one voice.
- A tune can carry a short message ("happy birthday · bob 🎂"), shown in italics under the player.
- Under it, a strip shows the whole tune, as the meshseq site's overview does: a coloured row per voice with each note at its pitch, a grey row for the drum hits, and thin bar lines. While it plays, a line moves across the strip to show where it is. Under the strip, each voice is named by the instrument it asks for (General MIDI names like "nylon guitar"; a chord part says "(chords)"), then "drums".
- **Text** shows the `sq1:` text, hidden at first, with **Copy** to put it on the clipboard so you can send the tune again. Over plain `http://` the browser may not allow copying; the text is then selected, ready for Ctrl+C.

In the channel list, a tune's preview reads **[Tune]**.

Inside other text, a tune starts with `sq1:` at the start of the message or after a space (not in the middle of a word), and runs to the next space or the end of the message. Tunes have no end marker and can end in characters like `. , ! ? )`. When a tune with one of `. , ) ! ? : "` straight after it doesn't play as written, it is tried once more without that last character, which then stays text: "listen: sq1:…!" plays. This is meshseq's own rule (0.11), so CoreScope finds the same tunes as other meshseq players. A tune must be exactly as sent: one with a character too many or too few at the end stays text.

One tune plays at a time: starting another stops the first, and leaving the page stops it. Something that only looks like a tune but doesn't decode (cut off or damaged) stays as text. The packet detail pane on the **Packets** page shows the same player.

The sound comes from meshseq's own reference player (meshseq 1.0, whose format is now stable: chords, fast arpeggios, swing and glide play as the tune was written), which loads only when a tune is on screen. Tunes sent as channel datagrams (not text) are not played yet.

## Channel keys

To decrypt messages, add channel keys to your `config.json`:

```json
{
  "channelKeys": {
    "public": "8b3387e9c5cdea6ac9e5edbaa115cd72"
  }
}
```

The key name (e.g., `"public"`) is a label for your reference. The value is the 16-byte hex encryption key for that channel.

See [Configuration](configuration.md) for details on `channelKeys` and `hashChannels`.

## Hash channels

The `hashChannels` config lists channel names that CoreScope should try to match by hash:

```json
{
  "hashChannels": ["#LongFast", "#test", "#sf"]
}
```

CoreScope computes the hash of each name and matches incoming packets to identify which channel they belong to.

## Region filter

Channels respect the region filter. Select a region to see only messages captured by observers in that area.

## Tips

- The default MeshCore "public" channel key is well-known — most community meshes use it
- If messages appear but show garbled text, your key may be wrong
- Not all packets are channel messages — only type "Channel Msg" (GRP_TXT) appears here
