# meshseq reference player (vendored)

`sq1-player.js` is the reference decoder and synth for meshseq `sq1:` tunes,
by gurton-thego: <https://github.com/gurton-thego/meshseq>, file
`site/sq1-player.js` at commit `76d44561e71fc96bdc9a06d593e68ef3f1762386`. MIT licence, see `LICENSE`.

Copied unmodified. SHA-256 of `sq1-player.js`:

    ff6abb8a981ec16dbe8a92ee0eb1c0412d2c3ea909d63b39fff912f283cdd5d5

It has no dependencies and no DOM, network or storage access; loaded as a
script it defines `window.SQ1`. `public/meshseq.js` loads it only when an
`sq1:` message is on screen. To update, copy the file from a newer commit into
a folder named after that commit, update this README and the path in
`public/meshseq.js`, and re-run `tests/unit/test-meshseq.js`
(`test-fixtures/meshseq/test-vectors.json` comes from the same commit).
