/* eslint-disable @typescript-eslint/require-await */
import { Test } from '@nestjs/testing';
import { SubmissionRoutingService } from './submission-routing.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubmissionsService } from './submissions.service';
import { SubmissionAccessService } from './submission-access.service';
import { PublicationCatalogService } from './publication-catalog.service';
import { SubmissionFileService } from './submission-file.service';
import { SubmissionEventsService } from './submission-events.service';
import { ReviewWorkflowService } from './review-workflow.service';
import { CopyeditWorkflowService } from './copyedit-workflow.service';
import { SectionEditorWorkflowService } from './section-editor-workflow.service';
import { SectionEditorAssignment } from '../entities/section-editor-assignment.entity';
import { JournalDirectoryService } from '../journals/journal-directory.service';
import { JournalIssuesService } from '../journals/journal-issues.service';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { SubmissionLifecycleService } from './submission-lifecycle.service';
import { SubmissionAiService } from './submission-ai.service';
import {
  getSubmissionTestServices,
  mockSubmissionsRepoFindBySlug,
  withStatusClaimSupport,
} from './submissions-service.testing';

import { aiClientServiceMock } from '../ai/ai-client.service.mock';
import { aiJobsServiceMock } from '../ai-jobs/ai-jobs.service.mock';
import { languageToolServiceMock } from './language-tool.service.mock';
import { Submission } from '../entities/submission.entity';
import { SubmissionFile } from '../entities/submission-file.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { ReviewAssignment } from '../entities/review-assignment.entity';
import { Review } from '../entities/review.entity';
import { CopyeditAssignment } from '../entities/copyedit-assignment.entity';
import { CopyeditNote } from '../entities/copyedit-note.entity';
import { User } from '../entities/user.entity';
import { RbacService } from '../rbac/rbac.service';
import { DocxGeneratorService } from './docx-generator.service';
import { ManuscriptStyleRegistryService } from '../manuscript-styles/manuscript-style-registry.service';
import { EventPublisherService } from '../messaging/event-publisher.service';
import { notificationsServiceMock } from '../notifications/notifications.service.mock';
import type { RequestUser } from '../common/types/request-user';
import type { ConstructorContent } from './constructor-content.types';
import type {
  DocxFormatSeverity,
  DocxFormatViolation,
} from './docx-format-checker';
import { hashConstructorContent } from './constructor-content-hash.util';
import { ManuscriptAnalysisService } from './manuscript-analysis.service';
import { PreSubmitAnalysisService } from './pre-submit-analysis.service';

describe('SubmissionsService.submit (constructor files)', () => {
  let service: SubmissionsService;
  let events: SubmissionEventsService;
  let lifecycle: SubmissionLifecycleService;
  let filesRepo: { find: jest.Mock; save: jest.Mock };
  let submissionsRepo: {
    findOne: jest.Mock;
    save: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let generateDocx: jest.SpyInstance;

  const authorUser: RequestUser = {
    sub: 'author-1',
    email: 'a@test.dev',
    roleSlugs: ['author'],
    permissionSlugs: [],
  };

  const minimalConstructorContent: ConstructorContent = {
    defaultDir: 'ltr',
    sections: [
      {
        id: 't1',
        kind: 'title',
        text: 'Title',
        dir: 'ltr',
        dirSource: 'manual',
      },
      {
        id: 'a1',
        kind: 'abstract',
        lang: 'en',
        text: 'Abstract text here for validation.',
        keywords: 'one, two, three',
        dir: 'ltr',
        dirSource: 'manual',
      },
      {
        id: 'a2',
        kind: 'abstract',
        lang: 'ar',
        text: 'ملخص عربي.',
        keywords: 'واحد, اثنان',
        dir: 'rtl',
        dirSource: 'manual',
      },
      {
        id: 'r1',
        kind: 'references',
        items: [{ lang: 'en', html: '<p>Author. Title. 2024.</p>' }],
        dir: 'ltr',
        dirSource: 'manual',
      },
    ],
  };

  function readyPreSubmitAnalysis() {
    const contentHash = hashConstructorContent(minimalConstructorContent)!;
    return {
      id: 'psa-1',
      analyzedAt: new Date().toISOString(),
      contentHash,
      formatIssues: [],
      grammarNotes: [],
      referenceIssues: [],
      aiUnavailable: false,
      acknowledged: true,
      acknowledgedAt: new Date().toISOString(),
    };
  }

  function draftConstructorRow(): Submission {
    return {
      id: 'sub-c',
      slug: 'constructor-paper',
      authorId: authorUser.sub,
      status: SubmissionStatus.DRAFT,
      constructorContent: minimalConstructorContent,
      preSubmitAnalysis: readyPreSubmitAnalysis(),
      articleType: 'research_article',
      keywords: 'one, two, three, four, five',
      keywordsAr: 'واحد, اثنان, ثلاثة, أربعة, خمسة',
      titleAr: 'عنوان',
      contributors: [
        {
          fullName: 'Author One',
          affiliation: 'University',
          sortOrder: 0,
          isCorresponding: true,
        },
      ],
      originalityConfirmed: true,
      fundingStatement: 'No external funding',
      conflictOfInterestStatement: 'None',
      ethicalApprovalReference: 'N/A',
      aiUsageStatement: 'None used',
      abstract: 'English abstract text.',
      abstractAr: 'ملخص.',
    } as unknown as Submission;
  }

  beforeEach(async () => {
    filesRepo = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn().mockResolvedValue(undefined),
    };

    submissionsRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (row: Submission) => row),
      manager: {
        transaction: jest.fn(async (fn: (em: unknown) => unknown) => {
          const submissionRepo = withStatusClaimSupport({
            save: jest.fn(async (row: Submission) => row),
          });
          return fn({
            getRepository: () => submissionRepo,
          });
        }),
      },
    };
    mockSubmissionsRepoFindBySlug(submissionsRepo, () => draftConstructorRow());

    const moduleRef = await Test.createTestingModule({
      providers: [
        SubmissionsService,
        SubmissionAccessService,
        PublicationCatalogService,
        SubmissionFileService,
        SubmissionEventsService,
        ReviewWorkflowService,
        {
          provide: SubmissionRoutingService,
          useValue: {
            routeOnSubmit: jest.fn().mockResolvedValue([]),
            assigneeIds: jest.fn().mockResolvedValue([]),
            assertReadySection: jest.fn().mockResolvedValue(undefined),
            sectionForJournal: jest.fn().mockResolvedValue({ id: 'section' }),
          },
        },
        CopyeditWorkflowService,
        SectionEditorWorkflowService,
        SubmissionLifecycleService,
        SubmissionAiService,
        ManuscriptAnalysisService,
        PreSubmitAnalysisService,
        { provide: getRepositoryToken(Submission), useValue: submissionsRepo },
        { provide: getRepositoryToken(SubmissionFile), useValue: filesRepo },
        { provide: getRepositoryToken(ReviewAssignment), useValue: {} },
        { provide: getRepositoryToken(Review), useValue: {} },
        { provide: getRepositoryToken(CopyeditAssignment), useValue: {} },
        { provide: getRepositoryToken(CopyeditNote), useValue: {} },
        {
          provide: getRepositoryToken(User),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getRepositoryToken(SectionEditorAssignment),
          useValue: {},
        },
        {
          provide: JournalMembershipService,
          useValue: {
            listJournalIdsForUser: jest.fn().mockResolvedValue([]),
            filterUserIdsInJournal: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: JournalIssuesService,
          useValue: {
            listPublishableIssues: jest.fn().mockResolvedValue([]),
            getIssueAcceptingArticleOrThrow: jest.fn(),
          },
        },
        {
          provide: JournalDirectoryService,
          useValue: {
            listOptions: jest.fn().mockResolvedValue([]),
            findJournal: jest.fn().mockResolvedValue(null),
            assertSubmittableJournal: jest.fn().mockResolvedValue({}),
          },
        },
        {
          provide: RbacService,
          useValue: {
            listUserIdsWithPermission: jest.fn().mockResolvedValue([]),
            listWorkflowNotificationRecipientIds: jest
              .fn()
              .mockResolvedValue([]),
            userHasPermission: jest.fn(),
          },
        },
        {
          provide: DocxGeneratorService,
          useValue: {
            generate: jest.fn().mockResolvedValue(Buffer.from('docx')),
          },
        },
        {
          provide: ManuscriptStyleRegistryService,
          useValue: {
            assertConstructorContentStyleKnown: jest.fn(),
            resolveEffectiveStyleId: jest.fn().mockReturnValue('default'),
            getProfile: jest.fn().mockReturnValue({}),
          },
        },
        { provide: EventPublisherService, useValue: { enqueue: jest.fn() } },
        notificationsServiceMock,
        {
          provide: ConfigService,
          useValue: { get: jest.fn((_k: string, def?: string) => def) },
        },
        aiClientServiceMock,

        aiJobsServiceMock,
        languageToolServiceMock,
      ],
    }).compile();

    ({ service, events, lifecycle } = getSubmissionTestServices(moduleRef));
    generateDocx = jest.spyOn(lifecycle, 'generateDocx').mockResolvedValue({
      kind: 'attached',
      file: { id: 'file-m', kind: 'manuscript' } as SubmissionFile,
    });
    jest
      .spyOn(events, 'enqueueSubmissionSubmittedForEditors')
      .mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps existing attachments when revision metadata fails validation', async () => {
    submissionsRepo.findOne.mockResolvedValueOnce({
      ...draftConstructorRow(),
      status: SubmissionStatus.REVISIONS_REQUESTED,
      originalityConfirmed: false,
    });
    await expect(
      service.submit('constructor-paper', authorUser, {
        presentConstructorManuscript: true,
        presentUploadedManuscript: false,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SUBMISSION_INCOMPLETE_ORIGINALITY' },
    });
    expect(generateDocx).not.toHaveBeenCalled();
    expect(filesRepo.save).not.toHaveBeenCalled();
  });

  it('attaches manuscript_constructor after validation on submit', async () => {
    filesRepo.find.mockResolvedValue([
      { kind: 'manuscript_constructor' },
    ] as SubmissionFile[]);

    await service.submit('constructor-paper', authorUser, {
      constructorContent: minimalConstructorContent,
      presentConstructorManuscript: true,
      presentUploadedManuscript: false,
    });

    expect(generateDocx).toHaveBeenCalledWith(
      'constructor-paper',
      authorUser,
      minimalConstructorContent,
      { attach: true, attachKind: 'manuscript_constructor' },
    );
  });

  it('requires a nonblank funding declaration at final submission', async () => {
    submissionsRepo.findOne.mockResolvedValueOnce({
      ...draftConstructorRow(),
      fundingStatement: '   ',
    });

    await expect(
      service.submit('constructor-paper', authorUser, {
        presentConstructorManuscript: true,
        presentUploadedManuscript: false,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SUBMISSION_INCOMPLETE_FUNDING' },
    });
    expect(generateDocx).not.toHaveBeenCalled();
  });

  it('does not require cover letter or title page when only constructor is presented', async () => {
    filesRepo.find.mockResolvedValue([
      { kind: 'manuscript_constructor' },
    ] as SubmissionFile[]);
    await expect(
      service.submit('constructor-paper', authorUser, {
        presentConstructorManuscript: true,
        presentUploadedManuscript: false,
      }),
    ).resolves.toBeDefined();
  });

  it('requires cover letter and title page in upload mode', async () => {
    const uploadDraft = {
      ...draftConstructorRow(),
      constructorContent: null,
    } as Submission;
    submissionsRepo.findOne.mockResolvedValueOnce(uploadDraft);
    filesRepo.find.mockResolvedValue([
      { kind: 'manuscript' },
    ] as SubmissionFile[]);

    await expect(
      service.submit('constructor-paper', authorUser),
    ).rejects.toThrow(BadRequestException);
    expect(generateDocx).not.toHaveBeenCalled();
  });

  describe('uploaded manuscript format gate', () => {
    const violation = (severity?: DocxFormatSeverity): DocxFormatViolation => ({
      code: severity === 'warning' ? 'LINE_NUMBERS_MISSING' : 'MARGIN_TOP',
      message: `${severity ?? 'legacy'} issue`,
      messageAr: 'مشكلة',
      expected: 'e',
      found: 'f',
      ...(severity ? { severity } : {}),
    });

    function uploadDraft(stored: DocxFormatViolation[] | null = null) {
      submissionsRepo.findOne.mockResolvedValueOnce({
        ...draftConstructorRow(),
        constructorContent: null,
        docxManuscriptViolations: stored,
      } as Submission);
      filesRepo.find.mockResolvedValue([
        { kind: 'cover_letter' },
        { kind: 'title_page' },
        { kind: 'manuscript' },
      ] as SubmissionFile[]);
    }

    function recheckFinds(violations: DocxFormatViolation[] | null) {
      return jest
        .spyOn(
          SubmissionFileService.prototype,
          'refreshManuscriptFormatViolations',
        )
        .mockImplementation(async (s: Submission) => {
          s.docxManuscriptViolations = violations;
        });
    }

    it('submits when the re-checked manuscript only has warnings', async () => {
      uploadDraft();
      const recheck = recheckFinds([violation('warning')]);
      await expect(
        service.submit('constructor-paper', authorUser),
      ).resolves.toBeDefined();
      expect(recheck).toHaveBeenCalledTimes(1);
    });

    it('blocks on formatting errors and reports only the blocking ones', async () => {
      uploadDraft();
      recheckFinds([violation('warning'), violation('error')]);
      const err: unknown = await service
        .submit('constructor-paper', authorUser)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      const body = (err as BadRequestException).getResponse() as {
        code: string;
        violations: DocxFormatViolation[];
      };
      expect(body.code).toBe('DOCX_FORMAT_VIOLATIONS');
      expect(body.violations.map((v) => v.code)).toEqual(['MARGIN_TOP']);
    });

    it('does not block on a stale stored result the re-check no longer finds', async () => {
      uploadDraft([violation()]);
      recheckFinds(null);
      await expect(
        service.submit('constructor-paper', authorUser),
      ).resolves.toBeDefined();
    });
  });
});
