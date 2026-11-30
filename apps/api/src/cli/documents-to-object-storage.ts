/**
 * Copies the generated PDFs of a `DOCUMENT_STORAGE=local` folder (`DOCUMENTS_DIR`)
 * to the object storage the `S3_*` settings name, at `documents/<same path>`, so
 * the API finds them after switching to `DOCUMENT_STORAGE=s3`
 * (docs/document-storage-plan.md P5a; runbook "Generated documents").
 *   node dist/cli/documents-to-object-storage.js
 * It overwrites the same keys and deletes nothing, so it can be run again.
 */
import { isObjectStorageConfigured } from '@ota/storage';

import {
  copyDocumentsToObjectStorage,
  documentsDirFromEnv,
} from '../documents/document-storage';
import {
  objectStorageFromEnv,
  objectStorageOptionsFromEnv,
} from '../storage/storage.module';

async function main(): Promise<void> {
  if (!isObjectStorageConfigured(objectStorageOptionsFromEnv())) {
    throw new Error('Set S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY first');
  }
  const dir = documentsDirFromEnv();
  const { copied } = await copyDocumentsToObjectStorage(dir, objectStorageFromEnv());
  console.log(
    `Copied ${copied} files from ${dir} to the object storage under documents/.`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
