import { S3ObjectStorage, type S3ObjectStorageOptions } from './s3';
import { InMemoryObjectStorage, type ObjectStorage } from './storage';

/** Whether the options name an endpoint and both credentials, so S3/MinIO is used. */
export function isObjectStorageConfigured(options: S3ObjectStorageOptions): boolean {
  return (
    Boolean(options.endpoint) &&
    Boolean(options.accessKeyId) &&
    Boolean(options.secretAccessKey)
  );
}

/**
 * Build the object storage for a deployment. Uses S3/MinIO when an endpoint and
 * credentials are configured; otherwise falls back to in-memory (dev/tests,
 * objects not persisted across restarts).
 */
export function createObjectStorage(options: S3ObjectStorageOptions): ObjectStorage {
  return isObjectStorageConfigured(options)
    ? new S3ObjectStorage(options)
    : new InMemoryObjectStorage();
}
