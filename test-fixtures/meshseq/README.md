# meshseq test data

- `test-vectors.json`: meshseq's own test vectors (codec revision 4), copied
  unmodified from <https://github.com/gurton-thego/meshseq> at commit
  `d87f75d77567c6ad09ba414beb670dca17e6c1ab` (MIT, gurton-thego). Used by `tests/unit/test-meshseq.js`.
- `e2e-seed.sql`: channel messages for `tests/e2e/test-meshseq-e2e.js`,
  written by `make-seed.js`. Apply after migration:
  `sqlite3 <db> < test-fixtures/meshseq/e2e-seed.sql`
