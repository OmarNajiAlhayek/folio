import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join, relative } from 'path';
import JSZip from 'jszip';
import { SubmissionFileService } from './submission-file.service';
import type { Submission } from '../entities/submission.entity';
import { damascusUniversityJournalV1 } from '../manuscript-styles/profiles/damascus-university-journal-v1.profile';

describe('SubmissionFileService.refreshManuscriptFormatViolations', () => {
  let uploadDir: string;
  let previousUploadDir: string | undefined;
  let filesRepo: { findOne: jest.Mock };
  let submissionsRepo: { update: jest.Mock; save: jest.Mock };
  let journals: { findJournal: jest.Mock };
  let service: SubmissionFileService;

  const stale = [
    {
      code: 'FONT_LATIN',
      message: 'stale',
      messageAr: 'stale',
      expected: 'Times New Roman',
      found: 'Calibri',
    },
  ];
  const submission = () =>
    ({
      id: 'sub-1',
      constructorContent: null,
      docxManuscriptViolations: stale,
    }) as unknown as Submission;

  beforeEach(() => {
    uploadDir = mkdtempSync(join(tmpdir(), 'folio-recheck-'));
    previousUploadDir = process.env.UPLOAD_DIR;
    // uploadRoot() resolves UPLOAD_DIR against the working directory.
    process.env.UPLOAD_DIR = relative(process.cwd(), uploadDir);
    filesRepo = { findOne: jest.fn() };
    submissionsRepo = { update: jest.fn(), save: jest.fn() };
    journals = { findJournal: jest.fn().mockResolvedValue(null) };
    service = new SubmissionFileService(
      submissionsRepo as never,
      filesRepo as never,
      {} as never,
      {} as never,
      {
        resolveEffectiveStyleId: () => damascusUniversityJournalV1.id,
        getProfile: () => damascusUniversityJournalV1,
      } as never,
      {} as never,
      journals as never,
      {} as never,
    );
  });

  afterEach(() => {
    process.env.UPLOAD_DIR = previousUploadDir;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it('re-checks the attached Word file with the current rules', async () => {
    copyFileSync(
      join(__dirname, '__fixtures__', 'damascus-author-template.docx'),
      join(uploadDir, 'm.docx'),
    );
    filesRepo.findOne.mockResolvedValue({
      originalName: 'paper.docx',
      storageKey: 'm.docx',
    });
    const s = submission();

    await service.refreshManuscriptFormatViolations(s);

    expect(s.docxManuscriptViolations).not.toEqual(stale);
    expect(
      s.docxManuscriptViolations?.every((v) => v.severity !== undefined),
    ).toBe(true);
    expect(submissionsRepo.update).toHaveBeenCalledWith('sub-1', {
      docxManuscriptViolations: s.docxManuscriptViolations,
    });
  });

  it('clears the result when the manuscript is no longer a Word file', async () => {
    filesRepo.findOne.mockResolvedValue({
      originalName: 'paper.pdf',
      storageKey: 'm.pdf',
    });
    const s = submission();

    await service.refreshManuscriptFormatViolations(s);

    expect(s.docxManuscriptViolations).toBeNull();
    expect(submissionsRepo.update).toHaveBeenCalledWith('sub-1', {
      docxManuscriptViolations: null,
    });
  });

  it('stores the journal-specific reference warning and leaves the uploaded file intact', async () => {
    const zip = await JSZip.loadAsync(
      readFileSync(
        join(__dirname, '__fixtures__', 'damascus-author-template.docx'),
      ),
    );
    zip.file(
      'word/document.xml',
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body><w:p><w:r><w:t>Evidence [9].</w:t></w:r></w:p>
      <w:p><w:r><w:t>References</w:t></w:r></w:p>
      <w:p><w:r><w:t>1. A source.</w:t></w:r></w:p></w:body></w:document>`,
    );
    const original = await zip.generateAsync({ type: 'nodebuffer' });
    const path = join(uploadDir, 'm.docx');
    writeFileSync(path, original);
    filesRepo.findOne.mockResolvedValue({
      originalName: 'paper.docx',
      storageKey: 'm.docx',
    });
    journals.findJournal.mockResolvedValue({ slug: 'medj' });
    const s = submission();
    s.journalId = 'journal-1';

    await service.refreshManuscriptFormatViolations(s);

    expect(s.docxManuscriptViolations).toContainEqual(
      expect.objectContaining({
        code: 'CITATION_UNMATCHED',
        severity: 'warning',
      }),
    );
    expect(submissionsRepo.update).toHaveBeenCalledWith('sub-1', {
      docxManuscriptViolations: s.docxManuscriptViolations,
    });
    expect(readFileSync(path).equals(original)).toBe(true);
  });

  it('keeps the upload-time result when the file is missing on disk', async () => {
    filesRepo.findOne.mockResolvedValue({
      originalName: 'paper.docx',
      storageKey: 'gone.docx',
    });
    const s = submission();

    await service.refreshManuscriptFormatViolations(s);

    expect(s.docxManuscriptViolations).toBe(stale);
    expect(submissionsRepo.update).not.toHaveBeenCalled();
  });
});
