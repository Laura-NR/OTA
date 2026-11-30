import { Global, Module } from '@nestjs/common';
import { createObjectStorage, type S3ObjectStorageOptions } from '@ota/storage';

export const OBJECT_STORAGE = 'ota:object-storage';

/** The `S3_*` settings of the environment. */
export function objectStorageOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): S3ObjectStorageOptions {
  return {
    bucket: env.S3_BUCKET ?? 'ota-documents',
    region: env.S3_REGION ?? 'us-east-1',
    endpoint: env.S3_ENDPOINT,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  };
}

/** The object storage the environment configures; the API and its commands share it. */
export function objectStorageFromEnv() {
  return createObjectStorage(objectStorageOptionsFromEnv());
}

/**
 * Provides object storage for credentials and assets. Uses S3/MinIO when
 * configured, otherwise an in-memory fallback so the API still boots in dev.
 * Global so feature modules can inject it without importing this module.
 */
@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      useFactory: objectStorageFromEnv,
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
