import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { EntityManager } from 'typeorm';
import { JournalSection } from '../entities/journal-section.entity';
import { SectionEditorAssignment } from '../entities/section-editor-assignment.entity';
import { SectionEditorLink } from '../entities/section-editor.entity';
import { Submission } from '../entities/submission.entity';
import { User } from '../entities/user.entity';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { ROLE_SLUGS } from '../rbac/permission-slugs';
import { SubmissionRoutingService } from './submission-routing.service';

describe('SubmissionRoutingService', () => {
  let service: SubmissionRoutingService;
  let linksFind: jest.Mock;
  let listUserIdsForJournal: jest.Mock;
  let filterUserIdsInJournal: jest.Mock;
  let filterStaffUserIdsInJournal: jest.Mock;
  let assignmentsFind: jest.Mock;
  let saved: unknown[];
  let usersFind: jest.Mock;

  const submission = {
    id: 'sub-1',
    journalId: 'journal-econj',
    sectionId: 'section-reviews',
    authorId: 'author-1',
  } as Submission;

  beforeEach(async () => {
    linksFind = jest.fn().mockResolvedValue([]);
    listUserIdsForJournal = jest.fn().mockResolvedValue([]);
    // By default everyone still holds their seat.
    filterUserIdsInJournal = jest
      .fn()
      .mockImplementation((ids: string[]) => Promise.resolve(ids));
    filterStaffUserIdsInJournal = jest
      .fn()
      .mockImplementation((ids: string[]) => Promise.resolve(ids));
    assignmentsFind = jest.fn().mockResolvedValue([]);
    saved = [];
    usersFind = jest.fn().mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        SubmissionRoutingService,
        { provide: getRepositoryToken(JournalSection), useValue: {} },
        {
          provide: getRepositoryToken(SectionEditorLink),
          useValue: { find: linksFind },
        },
        {
          provide: getRepositoryToken(SectionEditorAssignment),
          useValue: {
            find: assignmentsFind,
            manager: {
              getRepository: (entity: unknown) =>
                entity === User
                  ? { find: usersFind }
                  : {
                      findOne: jest.fn().mockResolvedValue(submission),
                    },
            },
          },
        },
        {
          provide: JournalMembershipService,
          useValue: {
            listUserIdsForJournal,
            filterUserIdsInJournal,
            filterStaffUserIdsInJournal,
          },
        },
      ],
    }).compile();
    service = moduleRef.get(SubmissionRoutingService);
  });

  function em(): EntityManager {
    return {
      getRepository: (entity: unknown) =>
        entity === User
          ? { find: usersFind }
          : {
              find: jest.fn().mockResolvedValue([]),
              create: (row: unknown) => row,
              save: jest.fn((rows: unknown[]) => {
                saved = rows;
                return Promise.resolve(rows);
              }),
            },
    } as unknown as EntityManager;
  }

  it('assigns every section editor linked to the section', async () => {
    linksFind.mockResolvedValue([
      { userId: 'se-1', canRecordDecision: true },
      { userId: 'se-2', canRecordDecision: false },
    ]);

    const ids = await service.routeOnSubmit(em(), submission, 'author-1');

    expect(ids).toEqual(['se-1', 'se-2']);
    expect(saved).toEqual([
      expect.objectContaining({
        sectionEditorId: 'se-1',
        canRecordDecision: true,
        assignedById: 'author-1',
      }),
      expect.objectContaining({
        sectionEditorId: 'se-2',
        canRecordDecision: false,
      }),
    ]);
    expect(listUserIdsForJournal).not.toHaveBeenCalled();
  });

  it('assigns the single editor-in-chief when the section has no editor', async () => {
    listUserIdsForJournal.mockImplementation((_journal: string, role: string) =>
      Promise.resolve(role === ROLE_SLUGS.EDITOR ? ['chief-1'] : []),
    );

    const ids = await service.routeOnSubmit(em(), submission, 'author-1');

    expect(ids).toEqual(['chief-1']);
    expect(listUserIdsForJournal).not.toHaveBeenCalledWith(
      submission.journalId,
      ROLE_SLUGS.JOURNAL_MANAGER,
    );
  });

  it('assigns the single journal manager when the chief seat is empty', async () => {
    listUserIdsForJournal.mockImplementation((_journal: string, role: string) =>
      Promise.resolve(role === ROLE_SLUGS.JOURNAL_MANAGER ? ['manager-1'] : []),
    );

    await expect(
      service.routeOnSubmit(em(), submission, 'author-1'),
    ).resolves.toEqual(['manager-1']);
  });

  it('skips linked section editors who no longer hold the seat', async () => {
    linksFind.mockResolvedValue([
      { userId: 'gone', canRecordDecision: true },
      { userId: 'se-2', canRecordDecision: false },
    ]);
    filterUserIdsInJournal.mockResolvedValue(['se-2']);

    await expect(
      service.routeOnSubmit(em(), submission, 'author-1'),
    ).resolves.toEqual(['se-2']);
  });

  it('falls back to the chief when every linked editor has lost the seat', async () => {
    linksFind.mockResolvedValue([{ userId: 'gone', canRecordDecision: true }]);
    filterUserIdsInJournal.mockResolvedValue([]);
    listUserIdsForJournal.mockImplementation((_journal: string, role: string) =>
      Promise.resolve(role === ROLE_SLUGS.EDITOR ? ['chief-1'] : []),
    );

    await expect(
      service.routeOnSubmit(em(), submission, 'author-1'),
    ).resolves.toEqual(['chief-1']);
  });

  it('does not reuse a previous assignee who lost their seat on resubmission', async () => {
    const existingEm = {
      getRepository: () => ({
        find: jest.fn().mockResolvedValue([{ sectionEditorId: 'gone' }]),
        create: (row: unknown) => row,
        save: jest.fn((rows: unknown[]) => {
          saved = rows;
          return Promise.resolve(rows);
        }),
      }),
    } as unknown as EntityManager;
    filterStaffUserIdsInJournal.mockResolvedValue([]);
    listUserIdsForJournal.mockImplementation((_journal: string, role: string) =>
      Promise.resolve(role === ROLE_SLUGS.EDITOR ? ['chief-1'] : []),
    );

    await expect(
      service.routeOnSubmit(existingEm, submission, 'author-1'),
    ).resolves.toEqual(['chief-1']);
  });

  it('only returns assignees who still hold a seat on the journal', async () => {
    assignmentsFind.mockResolvedValue([
      { sectionEditorId: 'kept' },
      { sectionEditorId: 'gone' },
    ]);
    filterStaffUserIdsInJournal.mockResolvedValue(['kept']);

    await expect(service.assigneeIds('sub-1')).resolves.toEqual(['kept']);
    expect(filterStaffUserIdsInJournal).toHaveBeenCalledWith(
      ['kept', 'gone'],
      submission.journalId,
    );
  });

  it('leaves the paper unassigned when both seats are empty', async () => {
    await expect(
      service.routeOnSubmit(em(), submission, 'author-1'),
    ).resolves.toEqual([]);
    expect(saved).toEqual([]);
  });

  it('falls back to the chief when the only linked editor is the author', async () => {
    linksFind.mockResolvedValue([
      { userId: 'author-1', canRecordDecision: true },
    ]);
    listUserIdsForJournal.mockImplementation((_journal: string, role: string) =>
      Promise.resolve(role === ROLE_SLUGS.EDITOR ? ['chief-1'] : []),
    );
    await expect(
      service.routeOnSubmit(em(), submission, 'author-1'),
    ).resolves.toEqual(['chief-1']);
  });

  it('falls back to the manager when the chief is the author', async () => {
    listUserIdsForJournal.mockImplementation((_journal: string, role: string) =>
      Promise.resolve(
        role === ROLE_SLUGS.EDITOR ? ['author-1'] : ['manager-1'],
      ),
    );
    await expect(
      service.routeOnSubmit(em(), submission, 'author-1'),
    ).resolves.toEqual(['manager-1']);
  });

  it('excludes contributors before choosing a fallback', async () => {
    linksFind.mockResolvedValue([
      { userId: 'coauthor', canRecordDecision: true },
    ]);
    listUserIdsForJournal.mockImplementation((_journal: string, role: string) =>
      Promise.resolve(role === ROLE_SLUGS.EDITOR ? ['chief-1'] : []),
    );
    usersFind.mockResolvedValue([
      { id: 'coauthor', email: 'COAUTHOR@example.com' },
      { id: 'chief-1', email: 'chief@example.com' },
    ]);
    const paper = {
      ...submission,
      contributors: [{ email: ' coauthor@example.com ' }],
    } as Submission;
    await expect(
      service.routeOnSubmit(em(), paper, 'author-1'),
    ).resolves.toEqual(['chief-1']);
  });

  it('does not send workflow messages to author or contributor assignees', async () => {
    assignmentsFind.mockResolvedValue(
      ['author-1', 'coauthor', 'chief-1'].map((sectionEditorId) => ({
        sectionEditorId,
      })),
    );
    usersFind.mockResolvedValue([
      { id: 'coauthor', email: 'coauthor@example.com' },
      { id: 'chief-1', email: 'chief@example.com' },
    ]);
    const paper = {
      ...submission,
      contributors: [{ email: 'coauthor@example.com' }],
    };
    const repo = (
      service as unknown as {
        assignmentsRepo: { manager: { getRepository: jest.Mock } };
      }
    ).assignmentsRepo;
    repo.manager.getRepository = jest.fn((entity: unknown) =>
      entity === User
        ? { find: usersFind }
        : { findOne: jest.fn().mockResolvedValue(paper) },
    );
    await expect(service.assigneeIds(submission.id)).resolves.toEqual([
      'chief-1',
    ]);
  });
});
