import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

import { isObjectStorageConfigured, type ObjectStorage } from '@ota/storage';

import { objectStorageOptionsFromEnv } from '../storage/storage.module';

export const DOCUMENT_STORAGE = 'ota:document-storage';

/** Where generated PDFs sit in the object storage; `documents.storage_key` omits it. */
export const DOCUMENT_OBJECT_PREFIX = 'documents/';

export interface DocumentStorage {
  save(key: string, data: Uint8Array): Promise<void>;
  read(key: string): Promise<Uint8Array>;
  /** Removes the file; one already missing counts as removed (PII Tier 2, D6a). */
  delete(key: string): Promise<void>;
}

/** Reads and writes generated PDFs under a local directory (`DOCUMENT_STORAGE=local`). */
export class LocalDocumentStorage implements DocumentStorage {
  constructor(private readonly baseDir: string) {}

  async save(key: string, data: Uint8Array): Promise<void> {
    const fullPath = join(this.baseDir, key);
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, data);
  }

  async read(key: string): Promise<Uint8Array> {
    return readFile(join(this.baseDir, key));
  }

  async delete(key: string): Promise<void> {
    await rm(join(this.baseDir, key), { force: true });
  }
}

/**
 * Keeps generated PDFs in the object storage at `documents/<key>`
 * (`DOCUMENT_STORAGE=s3`, docs/document-storage-plan.md), so any API instance
 * can read them. A missing object throws, as a missing file does.
 */
export class ObjectDocumentStorage implements DocumentStorage {
  constructor(private readonly objects: ObjectStorage) {}

  async save(key: string, data: Uint8Array): Promise<void> {
    await this.objects.put(`${DOCUMENT_OBJECT_PREFIX}${key}`, data, 'application/pdf');
  }

  async read(key: string): Promise<Uint8Array> {
    const object = await this.objects.get(`${DOCUMENT_OBJECT_PREFIX}${key}`);
    if (!object) {
      throw new Error(`Document file ${key} is missing from the object storage`);
    }
    return object.body;
  }

  async delete(key: string): Promise<void> {
    await this.objects.delete(`${DOCUMENT_OBJECT_PREFIX}${key}`);
  }
}

/** The folder `DOCUMENT_STORAGE=local` writes to. */
export function documentsDirFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.DOCUMENTS_DIR ?? join(process.cwd(), '.documents');
}

/**
 * The document storage `DOCUMENT_STORAGE` names: `local` (the default) or `s3`.
 * `s3` without a complete `S3_*` configuration, or any other value, throws so
 * the API refuses to start rather than keep invoices in memory.
 */
export function documentStorageFromEnv(
  objects: ObjectStorage,
  env: NodeJS.ProcessEnv = process.env,
): DocumentStorage {
  const kind = env.DOCUMENT_STORAGE ?? 'local';
  if (kind === 'local') {
    return new LocalDocumentStorage(documentsDirFromEnv(env));
  }
  if (kind === 's3') {
    if (!isObjectStorageConfigured(objectStorageOptionsFromEnv(env))) {
      throw new Error(
        'DOCUMENT_STORAGE=s3 needs S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY',
      );
    }
    return new ObjectDocumentStorage(objects);
  }
  throw new Error(`DOCUMENT_STORAGE must be "local" or "s3", not "${kind}"`);
}

/**
 * Copies every file under `dir` to the object storage at `documents/<relative
 * path>`, the key `ObjectDocumentStorage` reads for the same `storage_key`.
 * It overwrites, so a second run is harmless, and deletes nothing.
 */
export async function copyDocumentsToObjectStorage(
  dir: string,
  objects: ObjectStorage,
): Promise<{ copied: number }> {
  const target = new ObjectDocumentStorage(objects);
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  let copied = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = join(entry.parentPath, entry.name);
    await target.save(
      relative(dir, fullPath).split(sep).join('/'),
      await readFile(fullPath),
    );
    copied += 1;
  }
  return { copied };
}
