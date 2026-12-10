# meshseq test data

- `test-vectors.json`: meshseq's own test vectors (codec revision 4, frozen since meshseq 1.0.0), copied
  unmodified from <https://github.com/gurton-thego/meshseq> at commit
  `b6d3bd3d0bb806ae0de4eea20dd1321f6ce0872d` (v1.0.0) (MIT, gurton-thego). Used by `tests/unit/test-meshseq.js`.
- `e2e-seed.sql`: channel messages for `tests/e2e/test-meshseq-e2e.js`,
  written by `make-seed.js`. Apply after migration:
  `sqlite3 <db> < test-fixtures/meshseq/e2e-seed.sql`
