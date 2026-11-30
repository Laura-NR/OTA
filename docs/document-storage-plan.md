# Generated PDFs in object storage (B12): plan for review

- **Date:** 2026-11-30
- **Status:** Approved 2026-11-30 by the owner, P1a–P5a as recommended. Built 2026-11-30 as
  §3 lists. §4's live test reads through `DocumentsService.read`, the call the download route
  makes, rather than over HTTP; the rig check also ran the built API image.
- **Reader:** the owner. This plan changes where vouchers, invoices and work orders are kept
  in production and what the nightly backup copies, so it is planned first.
- **Migration:** none (no schema change; `documents.storage_key` keeps its values).
  **New dependency:** none (`@aws-sdk/client-s3` is already used by `packages/storage`;
  `rclone` is already in the backup image). **New route:** none. **Data change:** only if you
  run the copy tool in P5, on data you choose.

## 1. Today

- The API renders each document to a PDF and saves it through `DocumentStorage`
  (`apps/api/src/documents/document-storage.ts`), which has one implementation:
  `LocalDocumentStorage`, a folder (`DOCUMENTS_DIR`, in dev `apps/api/.documents`). The
  `documents` row keeps the file's key, `<bookingCode>/<type>-<n>.pdf`.
- Reads go through the API only: the download route (`GET /documents/:id/download`, owner or
  ops) and the email attachments. No PDF has a public URL, and that does not change.
- Production (`deploy/compose.prod.yml`) mounts a `documents` volume on the API and on the
  `backup` service. The nightly backup tars that volume into an encrypted archive next to the
  database dump, and a live restore unpacks it over the volume.
- Uploads (supplier documents, photos, payment proofs, affidavit scans) and proposal PDFs
  already live in object storage (`packages/storage`, MinIO in dev, the provider's S3 in
  production, D12a). Without the `S3_*` keys that storage falls back to **memory**: files
  disappear when the API restarts. That silent fallback is acceptable for dev uploads but not
  for invoices.
- D12 (2026-11-08, as recommended) chose "PDFs on a volume now, S3 later". B12 is the "later".
  What it buys: PDFs live with the uploads, off the server's disk, and a second API instance
  becomes possible (the volume ties PDFs to one machine).

## 2. Decisions (options and recommendation)

**P1. How the API chooses where PDFs go.**
- **(a) Recommended: an explicit setting.** `DOCUMENT_STORAGE=local` (the default, today's
  folder) or `DOCUMENT_STORAGE=s3`. With `s3` the API **refuses to start** unless the `S3_*`
  endpoint and keys are set, so a mistyped key can never put invoices into memory. Any other
  value also refuses to start.
- (b) Automatic: object storage whenever the `S3_*` keys are set, otherwise the folder. Less to
  configure, but adding the keys for uploads would move PDFs too, and PDFs already saved in
  the folder would no longer be found.

**P2. Where in the bucket.**
- **(a) Recommended: the platform bucket, under `documents/`.** A PDF is kept at
  `documents/<storage_key>`; the adapter adds the prefix, so the `documents` rows are the same
  whichever storage is used. Proposal PDFs (`proposals/`) and photos already share that bucket
  this way. A provider retention rule for fiscal documents (open with counsel, PII Tier 2) can
  target the prefix.
- (b) A separate bucket (`S3_DOCUMENTS_BUCKET`). It separates access and lifecycle completely,
  but it is one more bucket, key and setting to manage.

**P3. Production.**
- **(a) Recommended: production uses object storage from the first deploy.** In
  `compose.prod.yml` the API gets `DOCUMENT_STORAGE: s3` and loses `DOCUMENTS_DIR` and the
  `documents` volume. Nothing is deployed yet, so nothing has to be moved. This replaces
  D12's "PDFs (a) now" with (b), and records that in `docs/decision-log.md`.
- (b) Build the adapter but leave production on the volume. You would switch later with the
  copy tool (P5) and a backup change at that point.

**P4. The nightly backup, if production uses object storage (P3a).**
- **(a) Recommended: the backup copies `documents/` from the bucket.** The backup job reads the
  bucket's `documents/` prefix with `rclone` into the same encrypted archive it makes today,
  so off-site coverage of the PDFs stays the same. A live restore writes them back to the
  bucket, and the drill only decrypts and lists them, as it does today. This needs read and
  write keys for the platform bucket in `deploy/backup.env` (`RCLONE_CONFIG_PLATFORM_*`), a
  second copy of the API's keys, like the SMTP lines already there.
- (b) Rely on the provider's versioning, as uploads do today (runbook: "Not covered: the
  uploads bucket"). This is simpler, but the invoices then have no off-site encrypted copy.
- (c) As (a), but the backup copies the whole bucket, uploads included. This closes the
  uploads gap too, but the backups then also hold supplier ID documents and affidavit scans,
  whose retention is a question for counsel. This is not recommended now.

**P5. PDFs already saved in a folder.**
- **(a) Recommended: a one-off command.** `node dist/cli/documents-to-object-storage.js` (in
  dev, `pnpm --filter @ota/api exec …`) copies every file under `DOCUMENTS_DIR` to
  `documents/<same path>`. It overwrites the same key, so running it twice is harmless, and it
  prints how many files it copied. It deletes nothing. You decide when to run it on dev data,
  or for a volume deployed under P3b. With P3a, production never needs it.
- (b) No tool. An old booking's documents come back by regenerating them
  (`POST /reservations/:id/documents`, the desk's "Regenerate"), which issues new rows and new
  files.

**Not changed:** a missing file still answers the download route with a server error and is
still left out of an email (logged), as it is today with a missing file on disk; documents
are still never deleted (PII Tier 2 waits on counsel); `/health/ready` still does not check
object storage; the analytics digest PDF is still emailed, never stored; dev and e2e stay on
the folder unless `DOCUMENT_STORAGE=s3` is set.

## 3. What would be built (with P1a–P5a)

1. `packages/storage`: a new export that says whether the `S3_*` options are complete, the same
   test `createObjectStorage` uses today, so the two cannot disagree.
2. `apps/api/src/documents/document-storage.ts`: `ObjectDocumentStorage` over `ObjectStorage`
   (`documents/` prefix, `application/pdf`, a missing object throws like a missing file), and
   `documentStorageFromEnv()` deciding P1a; `documents.module.ts` uses it. The doc comment on
   `LocalDocumentStorage` is updated.
3. `apps/api/src/cli/documents-to-object-storage.ts` (P5a).
4. `deploy/compose.prod.yml`, `deploy/api.env.example`, `deploy/backup.env.example`,
   `deploy/backup/ota-backup.sh` (P3a, P4a); `turbo.json` passes `DOCUMENT_STORAGE` to dev.
5. Docs: runbook (settings, backups and restore, "Credential/media uploads fail"),
   `docs/deployment-plan.md` D12/B12, `docs/decision-log.md`, readiness §3/§4,
   `docs/pii-at-rest-review.md` (where PDFs are kept).

## 4. How it would be proved

- Unit (API, no network): the adapter over the in-memory storage (prefix, content type, a
  missing key throws); `documentStorageFromEnv` for `local`, unset, `s3` with and without
  keys, and an unknown value; the copy command over a temporary folder.
- Live, gated on `RUN_DB_INTEGRATION=1` and `S3_*` (as the existing MinIO round-trip is):
  generate a reservation's documents into MinIO, download one through the route, check the
  bytes start with `%PDF-`, and check that the object sits under `documents/`.
- e2e: the documents and confirmation specs run once with the dev stack on
  `DOCUMENT_STORAGE=s3` and MinIO, and once on the folder (the default suite).
- Backup (P4a): on a throwaway production-like stack with a MinIO standing in for the
  provider (the 2026-11-28 rig method, the owner's `deploy/*.env` unread): a backup, then a
  drill that lists the PDFs, then a live restore into an emptied `documents/` prefix that puts
  them back.
- The usual verify (lint, format, typecheck, test, build, full e2e, the 19 live tests).
