# meshseq test data

- `test-vectors.json`: meshseq's own test vectors (codec revision 4, meshseq 0.9.0), copied
  unmodified from <https://github.com/gurton-thego/meshseq> at commit
  `fc4b255a5692c5962e2f561a870b0803f93ec805` (MIT, gurton-thego). Used by `tests/unit/test-meshseq.js`.
- `e2e-seed.sql`: channel messages for `tests/e2e/test-meshseq-e2e.js`,
  written by `make-seed.js`. Apply after migration:
  `sqlite3 <db> < test-fixtures/meshseq/e2e-seed.sql`
