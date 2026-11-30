import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { resolveUploadRoot } from '../common/upload-root';
import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { SubmissionFile } from '../entities/submission-file.entity';

/** Drops every public file on a submission (retract, or before a re-publish). */
export async function clearPublicSubmissionFiles(
  em: EntityManager,
  submissionId: string,
): Promise<void> {
  await em
    .getRepository(SubmissionFile)
    .createQueryBuilder()
    .update(SubmissionFile)
    .set({ isPublic: false })
    .where('submission_id = :submissionId', { submissionId })
    .andWhere('is_public = true')
    .execute();
}

/** Bind the editor's approval to the selected PDF and its actual bytes. */
export async function setPublishedManuscriptFile(
  em: EntityManager,
  submissionId: string,
  fileId: string,
  editorId: string,
): Promise<void> {
  const repo = em.getRepository(SubmissionFile);
  if (!fileId) throw new BadRequestException('Select a final PDF galley');
  const file = await repo.findOne({
    where: {
      id: fileId,
      submissionId,
      kind: 'manuscript',
      mimeType: 'application/pdf',
    },
    lock: { mode: 'pessimistic_write' },
  });
  if (!file)
    throw new BadRequestException(
      'Select a PDF manuscript belonging to this submission',
    );
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const raw of createReadStream(
    join(resolveUploadRoot(), file.storageKey),
  )) {
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw));
    hash.update(chunk);
    bytes += chunk.length;
  }
  if (!bytes || bytes !== Number(file.sizeBytes))
    throw new BadRequestException('The galley file is incomplete');
  await clearPublicSubmissionFiles(em, submissionId);
  await repo.update(file.id, { isPublic: true });
  await em.query(
    'INSERT INTO publication_approvals (submission_id, file_id, approved_by, sha256) VALUES ($1,$2,$3,$4)',
    [submissionId, file.id, editorId, hash.digest('hex')],
  );
}
