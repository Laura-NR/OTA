import { Module } from '@nestjs/common';
import type { ObjectStorage } from '@ota/storage';

import { OBJECT_STORAGE } from '../storage/storage.module';
import { DOCUMENT_RENDERER, PlaywrightDocumentRenderer } from './document-renderer';
import { DOCUMENT_STORAGE, documentStorageFromEnv } from './document-storage';
import { DocumentDownloadsController } from './document-downloads.controller';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  controllers: [DocumentsController, DocumentDownloadsController],
  providers: [
    DocumentsService,
    { provide: DOCUMENT_RENDERER, useClass: PlaywrightDocumentRenderer },
    {
      provide: DOCUMENT_STORAGE,
      useFactory: (objects: ObjectStorage) => documentStorageFromEnv(objects),
      inject: [OBJECT_STORAGE],
    },
  ],
  exports: [DocumentsService, DOCUMENT_RENDERER, DOCUMENT_STORAGE],
})
export class DocumentsModule {}
