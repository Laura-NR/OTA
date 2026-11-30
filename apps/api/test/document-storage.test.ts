import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InMemoryObjectStorage } from '@ota/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  copyDocumentsToObjectStorage,
  documentStorageFromEnv,
  LocalDocumentStorage,
  ObjectDocumentStorage,
} from '../src/documents/document-storage';

const PDF = new Uint8Array([37, 80, 68, 70, 45]);
const S3_ENV = {
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY_ID: 'minio',
  S3_SECRET_ACCESS_KEY: 'minio123',
};

describe('ObjectDocumentStorage', () => {
  it('keeps a PDF under documents/ with the PDF content type', async () => {
    const objects = new InMemoryObjectStorage();
    const storage = new ObjectDocumentStorage(objects);

    await storage.save('DEMO0001/invoice-1.pdf', PDF);

    const object = await objects.get('documents/DEMO0001/invoice-1.pdf');
    expect(object?.contentType).toBe('application/pdf');
    expect(Array.from(await storage.read('DEMO0001/invoice-1.pdf'))).toEqual(
      Array.from(PDF),
    );
    expect(await objects.get('DEMO0001/invoice-1.pdf')).toBeNull();
  });

  it('throws for a missing PDF, as a missing file does', async () => {
    const storage = new ObjectDocumentStorage(new InMemoryObjectStorage());

    await expect(storage.read('DEMO0001/voucher-1.pdf')).rejects.toThrow(
      'DEMO0001/voucher-1.pdf',
    );
  });
});

describe('documentStorageFromEnv', () => {
  const objects = new InMemoryObjectStorage();

  it('keeps PDFs in the folder when DOCUMENT_STORAGE is unset or local', () => {
    expect(documentStorageFromEnv(objects, { DOCUMENTS_DIR: '/tmp/x' })).toBeInstanceOf(
      LocalDocumentStorage,
    );
    expect(
      documentStorageFromEnv(objects, { DOCUMENT_STORAGE: 'local', ...S3_ENV }),
    ).toBeInstanceOf(LocalDocumentStorage);
  });

  it('keeps PDFs in the object storage with DOCUMENT_STORAGE=s3 and the S3 keys', () => {
    expect(
      documentStorageFromEnv(objects, { DOCUMENT_STORAGE: 's3', ...S3_ENV }),
    ).toBeInstanceOf(ObjectDocumentStorage);
  });

  it('refuses s3 without a complete S3 configuration, so invoices never sit in memory', () => {
    expect(() => documentStorageFromEnv(objects, { DOCUMENT_STORAGE: 's3' })).toThrow(
      'DOCUMENT_STORAGE=s3 needs',
    );
    expect(() =>
      documentStorageFromEnv(objects, {
        DOCUMENT_STORAGE: 's3',
        ...S3_ENV,
        S3_SECRET_ACCESS_KEY: '',
      }),
    ).toThrow('DOCUMENT_STORAGE=s3 needs');
  });

  it('refuses any other value', () => {
    expect(() => documentStorageFromEnv(objects, { DOCUMENT_STORAGE: 'S3' })).toThrow(
      'DOCUMENT_STORAGE must be',
    );
  });
});

describe('copyDocumentsToObjectStorage', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ota-documents-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('copies each file to the key the object storage reads for the same storage key', async () => {
    const local = new LocalDocumentStorage(dir);
    await local.save('DEMO0001/invoice-1.pdf', PDF);
    await local.save('DEMO0002/voucher-1.pdf', new Uint8Array([1, 2]));
    await mkdir(join(dir, 'EMPTY'));
    const objects = new InMemoryObjectStorage();

    expect(await copyDocumentsToObjectStorage(dir, objects)).toEqual({ copied: 2 });
    // A second run overwrites the same keys.
    expect(await copyDocumentsToObjectStorage(dir, objects)).toEqual({ copied: 2 });

    const target = new ObjectDocumentStorage(objects);
    expect(Array.from(await target.read('DEMO0001/invoice-1.pdf'))).toEqual(
      Array.from(PDF),
    );
    expect(Array.from(await target.read('DEMO0002/voucher-1.pdf'))).toEqual([1, 2]);
  });

  it('fails when the folder does not exist', async () => {
    await expect(
      copyDocumentsToObjectStorage(join(dir, 'missing'), new InMemoryObjectStorage()),
    ).rejects.toThrow();
  });
});
