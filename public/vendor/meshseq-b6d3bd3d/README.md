# meshseq reference player (vendored)

`sq1-player.js` is the reference decoder and synth for meshseq `sq1:` tunes,
by gurton-thego: <https://github.com/gurton-thego/meshseq>, file
`site/sq1-player.js` at commit `b6d3bd3d0bb806ae0de4eea20dd1321f6ce0872d` (release v1.0.0). MIT licence, see `LICENSE`.

Copied unmodified. SHA-256 of `sq1-player.js`:

    9e7c511a9c5093073d2b6d0f29082c0535e7a9d58583f1bffcf71c83640492a9

It has no dependencies and no DOM, network or storage access; loaded as a
script it defines `window.SQ1`. `public/meshseq.js` loads it only when an
`sq1:` message is on screen. To update, copy the file from a newer commit into
a folder named after that commit, update this README and the path in
`public/meshseq.js`, and re-run `tests/unit/test-meshseq.js`
(`test-fixtures/meshseq/test-vectors.json` comes from the same commit).
