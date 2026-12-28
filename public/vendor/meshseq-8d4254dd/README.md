# meshseq reference player (vendored)

`sq1-player.js` is the reference decoder and synth for meshseq `sq1:` tunes,
by gurton-thego: <https://github.com/gurton-thego/meshseq>, file
`site/sq1-player.js` at commit `8d4254dd203b8d7356a1688e875f3a968b2f439e` (release v1.1.0). MIT licence, see `LICENSE`.

Copied unmodified. SHA-256 of `sq1-player.js`:

    f6803b495be2b195af144ea43d412f67b06729d97480f3ff094b7224d714a246

It has no dependencies and no DOM, network or storage access; loaded as a
script it defines `window.SQ1`. `public/meshseq.js` loads it only when an
`sq1:` message is on screen. To update, copy the file from a newer commit into
a folder named after that commit, update this README and the path in
`public/meshseq.js`, and re-run `tests/unit/test-meshseq.js`
(`test-fixtures/meshseq/test-vectors.json` comes from the same commit).
