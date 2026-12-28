# meshseq test data

- `test-vectors.json`: meshseq's own test vectors (codec revision 4, frozen since meshseq 1.0.0), copied
  unmodified from <https://github.com/gurton-thego/meshseq> at commit
  `8d4254dd203b8d7356a1688e875f3a968b2f439e` (v1.1.0) (MIT, gurton-thego). Used by `tests/unit/test-meshseq.js`.
- `e2e-seed.sql`: channel messages for `tests/e2e/test-meshseq-e2e.js`,
  written by `make-seed.js`. Apply after migration:
  `sqlite3 <db> < test-fixtures/meshseq/e2e-seed.sql`
