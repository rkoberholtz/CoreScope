# meshseq reference player (vendored)

`sq1-player.js` is the reference decoder and synth for meshseq `sq1:` tunes,
by gurton-thego: <https://github.com/gurton-thego/meshseq>, file
`site/sq1-player.js` at commit `fc4b255a5692c5962e2f561a870b0803f93ec805`. MIT licence, see `LICENSE`.

Copied unmodified. SHA-256 of `sq1-player.js`:

    122177b36f492d8545efe847b0f92b0fa08cd1c89767d240c6b6c147aec142ec

It has no dependencies and no DOM, network or storage access; loaded as a
script it defines `window.SQ1`. `public/meshseq.js` loads it only when an
`sq1:` message is on screen. To update, copy the file from a newer commit into
a folder named after that commit, update this README and the path in
`public/meshseq.js`, and re-run `tests/unit/test-meshseq.js`
(`test-fixtures/meshseq/test-vectors.json` comes from the same commit).
