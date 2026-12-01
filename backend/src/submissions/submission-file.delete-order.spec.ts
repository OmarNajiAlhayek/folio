import { BadRequestException } from '@nestjs/common';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RequestUser } from '../common/types/request-user';
import type { SubmissionFile } from '../entities/submission-file.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { SubmissionFileService } from './submission-file.service';

describe('SubmissionFileService deletion ordering', () => {
  let uploadDir: string;
  let previousUploadDir: string | undefined;

  const author: RequestUser = {
    sub: 'author-1',
    email: 'author@test.dev',
    roleSlugs: ['author'],
    permissionSlugs: [],
  };

  beforeEach(() => {
    previousUploadDir = process.env.UPLOAD_DIR;
    uploadDir = mkdtempSync(join(tmpdir(), 'folio-file-del-'));
    process.env.UPLOAD_DIR = uploadDir;
  });

  afterEach(() => {
    if (previousUploadDir === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = previousUploadDir;
    }
    rmSync(uploadDir, { recursive: true, force: true });
  });

  function buildService(opts: {
    file: Partial<SubmissionFile>;
    approvalRows?: unknown[];
    removeError?: Error;
    remainingCount?: number;
  }) {
    const fileRow = {
      id: 'file-1',
      submissionId: 'sub-1',
      storageKey: 'galley.pdf',
      kind: 'manuscript',
      isPublic: false,
      ...opts.file,
    } as SubmissionFile;

    const repoRemove = opts.removeError
      ? jest.fn().mockRejectedValue(opts.removeError)
      : jest.fn().mockResolvedValue(undefined);
    const repoCount = jest.fn().mockResolvedValue(opts.remainingCount ?? 0);
    const emQuery = jest.fn().mockResolvedValue(opts.approvalRows ?? []);

    const filesRepo = {
      findOne: jest.fn().mockResolvedValue(fileRow),
      find: jest.fn().mockResolvedValue([fileRow]),
      manager: {
        transaction: jest.fn(async (run: (em: unknown) => Promise<unknown>) =>
          run({
            query: emQuery,
            getRepository: () => ({
              remove: repoRemove,
              count: repoCount,
            }),
          }),
        ),
      },
    };

    const access = {
      getBySlugOrThrow: jest.fn().mockResolvedValue({
        id: 'sub-1',
        slug: 'paper-1',
        authorId: author.sub,
        status: SubmissionStatus.REVISIONS_REQUESTED,
      }),
    };

    const service = new SubmissionFileService(
      {} as never,
      filesRepo as never,
      {} as never,
      access as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    return { service, repoRemove, emQuery };
  }

  it('keeps bytes on disk when database removal is rejected', async () => {
    const filePath = join(uploadDir, 'galley.pdf');
    writeFileSync(filePath, Buffer.from('%PDF-1.4\n'));

    const { service } = buildService({
      file: { storageKey: 'galley.pdf' },
      removeError: new Error('violates foreign key constraint'),
    });

    await expect(
      service.deleteFile('paper-1', 'file-1', author),
    ).rejects.toThrow('violates foreign key constraint');
    expect(existsSync(filePath)).toBe(true);
  });

  it('rejects deletion when an approval record references the file without touching disk', async () => {
    const filePath = join(uploadDir, 'approved.pdf');
    writeFileSync(filePath, Buffer.from('%PDF-1.4\n'));

    const { service, repoRemove } = buildService({
      file: { storageKey: 'approved.pdf' },
      approvalRows: [{ '?column?': 1 }],
    });

    await expect(
      service.deleteFile('paper-1', 'file-1', author),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repoRemove).not.toHaveBeenCalled();
    expect(existsSync(filePath)).toBe(true);
  });

  it('rejects replaceSubmissionFilesOfKind for approved files without touching disk', async () => {
    const filePath = join(uploadDir, 'approved-replace.pdf');
    writeFileSync(filePath, Buffer.from('%PDF-1.4\n'));

    const { service, repoRemove } = buildService({
      file: { storageKey: 'approved-replace.pdf' },
      approvalRows: [{ '?column?': 1 }],
    });

    await expect(
      service.replaceSubmissionFilesOfKind('sub-1', 'manuscript'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repoRemove).not.toHaveBeenCalled();
    expect(existsSync(filePath)).toBe(true);
  });

  it('unlinks bytes only after database removal succeeds and no row still references storageKey', async () => {
    const filePath = join(uploadDir, 'unlinked.pdf');
    writeFileSync(filePath, Buffer.from('%PDF-1.4\n'));

    const { service, repoRemove } = buildService({
      file: { storageKey: 'unlinked.pdf' },
      remainingCount: 0,
    });

    await service.deleteFile('paper-1', 'file-1', author);
    expect(repoRemove).toHaveBeenCalledTimes(1);
    expect(existsSync(filePath)).toBe(false);
  });

  it('keeps bytes on disk if another file row still shares the storageKey', async () => {
    const filePath = join(uploadDir, 'shared.pdf');
    writeFileSync(filePath, Buffer.from('%PDF-1.4\n'));

    const { service } = buildService({
      file: { storageKey: 'shared.pdf' },
      remainingCount: 1,
    });

    await service.deleteFile('paper-1', 'file-1', author);
    expect(existsSync(filePath)).toBe(true);
  });
});
