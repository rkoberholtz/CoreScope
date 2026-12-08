# meshseq reference player (vendored)

`sq1-player.js` is the reference decoder and synth for meshseq `sq1:` tunes,
by gurton-thego: <https://github.com/gurton-thego/meshseq>, file
`site/sq1-player.js` at commit `fbcbe3b84c0816eb2dfc44cd3b35a1e5b53eac2b`. MIT licence, see `LICENSE`.

Copied unmodified. SHA-256 of `sq1-player.js`:

    4277fe8af74ceea6a34ea8d2ba7cf7da514139e83be163d7e95d5e8f98e20f91

It has no dependencies and no DOM, network or storage access; loaded as a
script it defines `window.SQ1`. `public/meshseq.js` loads it only when an
`sq1:` message is on screen. To update, copy the file from a newer commit into
a folder named after that commit, update this README and the path in
`public/meshseq.js`, and re-run `tests/unit/test-meshseq.js`
(`test-fixtures/meshseq/test-vectors.json` comes from the same commit).
