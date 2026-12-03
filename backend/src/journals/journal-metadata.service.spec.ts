import { NotFoundException, ValidationPipe } from '@nestjs/common';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGuard } from '@nestjs/passport';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { RequestUser } from '../common/types/request-user';
import { JournalIssue } from '../entities/journal-issue.entity';
import { Journal } from '../entities/journal.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { Submission } from '../entities/submission.entity';
import { OaiPmhController } from '../oai/oai-pmh.controller';
import { OaiPmhService } from '../oai/oai-pmh.service';
import { PublicJournalsController } from '../public/public-journals.controller';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import { PublicationCatalogService } from '../submissions/publication-catalog.service';
import { EditorialBoardService } from './editorial-board.service';
import { JournalAdminController } from './journal-admin.controller';
import { JournalMembershipService } from './journal-membership.service';
import {
  JournalMetadataService,
  type EditableJournal,
} from './journal-metadata.service';
import { JournalPortalService } from './journal-portal.service';
import { JournalSectionsService } from './journal-sections.service';

const MANAGER: RequestUser = {
  sub: 'jm-1',
  email: 'jm@example.test',
  roleSlugs: [ROLE_SLUGS.JOURNAL_MANAGER],
  permissionSlugs: [
    PERMISSION_SLUGS.JOURNAL_EDIT_METADATA,
    PERMISSION_SLUGS.JOURNAL_EDIT_TITLES,
    PERMISSION_SLUGS.JOURNAL_EDIT_ISSN,
  ],
};

const EDITOR: RequestUser = {
  sub: 'ed-1',
  email: 'ed@example.test',
  roleSlugs: [ROLE_SLUGS.EDITOR],
  permissionSlugs: [
    PERMISSION_SLUGS.JOURNAL_EDIT_METADATA,
    PERMISSION_SLUGS.JOURNAL_EDIT_ISSN,
  ],
};

const SYSTEM_MANAGER: RequestUser = {
  sub: 'sm-1',
  email: 'sm@example.test',
  roleSlugs: [ROLE_SLUGS.SYSTEM_MANAGER],
  permissionSlugs: [PERMISSION_SLUGS.JOURNAL_EDIT_ISSN],
};

function medj(): Journal {
  return {
    id: 'journal-medj',
    slug: 'medj',
    titleAr: 'مجلة جامعة دمشق للعلوم الطبية',
    titleEn: 'Damascus University Journal for Medical Sciences',
    issn: '2072-2265',
    eissn: '2789-6889',
    descriptionAr: null,
    descriptionEn: null,
    isActive: true,
    sortOrder: 7,
    updatedAt: new Date('2026-09-12T00:00:00.000Z'),
  } as Journal;
}

describe('JournalMetadataService', () => {
  let moduleRef: TestingModule;
  let service: JournalMetadataService;
  let journal: Journal;
  let journalsRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    update: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let listJournalIdsForUser: jest.Mock;

  beforeEach(async () => {
    journal = medj();
    const transactionManager = {
      query: jest.fn().mockResolvedValue([]),
      getRepository: () => journalsRepo,
    };
    journalsRepo = {
      find: jest.fn().mockResolvedValue([journal]),
      // A slug lookup finds the journal; the ISSN clash lookup (an OR array)
      // finds nothing unless a test says otherwise.
      findOne: jest.fn(({ where }: { where: unknown }) =>
        Promise.resolve(Array.isArray(where) ? null : journal),
      ),
      update: jest.fn((_id: string, patch: Partial<Journal>) => {
        Object.assign(journal, patch);
        return Promise.resolve({ affected: 1 });
      }),
      manager: {
        transaction: jest.fn(
          (
            run: (
              manager: typeof transactionManager,
            ) => Promise<EditableJournal>,
          ) => run(transactionManager),
        ),
      },
    };
    listJournalIdsForUser = jest.fn().mockResolvedValue(['journal-medj']);

    moduleRef = await Test.createTestingModule({
      controllers: [
        JournalAdminController,
        PublicJournalsController,
        OaiPmhController,
      ],
      providers: [
        JournalMetadataService,
        JournalPortalService,
        OaiPmhService,
        { provide: getRepositoryToken(Journal), useValue: journalsRepo },
        {
          provide: getRepositoryToken(JournalIssue),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getRepositoryToken(Submission),
          useValue: {
            findOne: () =>
              Promise.resolve({
                slug: 'example-article',
                status: SubmissionStatus.PUBLISHED,
                title: 'Example article',
                publishedAt: new Date('2026-09-11T00:00:00Z'),
                updatedAt: new Date('2026-09-11T00:00:00Z'),
                journal,
              }),
          },
        },
        {
          provide: ConfigService,
          useValue: new ConfigService({
            PUBLIC_SITE_URL: 'https://journals.example.test',
            OAI_ADMIN_EMAIL: 'metadata@example.test',
            OAI_REPOSITORY_IDENTIFIER: 'journals.example.test',
          }),
        },
        { provide: PublicationCatalogService, useValue: {} },
        { provide: EditorialBoardService, useValue: {} },
        { provide: JournalSectionsService, useValue: {} },
        {
          provide: JournalMembershipService,
          useValue: { listJournalIdsForUser },
        },
      ],
    })
      .overrideGuard(AuthGuard('jwt'))
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest<{
            headers: Record<string, string | undefined>;
            user?: RequestUser;
          }>();
          req.user = [SYSTEM_MANAGER, MANAGER, EDITOR].find(
            (actor) => actor.sub === req.headers['x-test-user'],
          );
          return !!req.user;
        },
      })
      .compile();

    service = moduleRef.get(JournalMetadataService);
  });

  it('applies ISSN field and journal scope rules on the HTTP settings routes', async () => {
    const app = moduleRef.createNestApplication<INestApplication<App>>();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
    await app.init();
    try {
      const browser = request(app.getHttpServer());
      const system = (slug: string) =>
        browser
          .patch(`/journals/${slug}`)
          .set('x-test-user', SYSTEM_MANAGER.sub);
      const manager = (slug: string) =>
        browser.patch(`/journals/${slug}`).set('x-test-user', MANAGER.sub);
      const editor = (slug: string) =>
        browser.patch(`/journals/${slug}`).set('x-test-user', EDITOR.sub);
      const other = {
        ...journal,
        id: 'journal-engj',
        slug: 'engj',
        issn: null,
        eissn: null,
      };
      const rows = [journal, other];
      journalsRepo.find.mockResolvedValue(rows);
      journalsRepo.findOne.mockImplementation(({ where }: { where: unknown }) =>
        Promise.resolve(
          Array.isArray(where)
            ? null
            : (rows.find(
                (row) => row.slug === (where as { slug: string }).slug,
              ) ?? null),
        ),
      );
      journalsRepo.update.mockImplementation(
        (id: string, patch: Partial<Journal>) => {
          Object.assign(rows.find((row) => row.id === id)!, patch);
          return Promise.resolve({ affected: 1 });
        },
      );

      await system('medj').send({ eissn: null }).expect(200);
      await system('engj').send({ issn: '2789-6854' }).expect(200);
      await browser
        .get('/journals/editable')
        .set('x-test-user', SYSTEM_MANAGER.sub)
        .expect(200)
        .expect(({ body }) =>
          expect(body).toEqual([
            expect.objectContaining({ slug: 'medj', eissn: null }),
            expect.objectContaining({ slug: 'engj', issn: '2789-6854' }),
          ]),
        );
      await manager('medj').send({ eissn: '2789-6889' }).expect(200);
      await manager('engj').send({ issn: null }).expect(403);
      await editor('medj')
        .send({
          issn: '2079-3170',
          eissn: '2790-5535',
          descriptionEn: 'New scope',
        })
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            issn: '2079-3170',
            eissn: '2790-5535',
            canEditIssns: true,
            canEditTitles: false,
          }),
        );
      await editor('engj').send({ issn: null }).expect(403);
      expect(other.issn).toBe('2789-6854');
      await browser
        .get('/public/journals/medj')
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({
            journal: { issn: '2079-3170', eissn: '2790-5535' },
          }),
        );
      await browser
        .get('/oai')
        .query({
          verb: 'GetRecord',
          identifier: 'oai:journals.example.test:example-article',
          metadataPrefix: 'oai_dc',
        })
        .expect(200)
        .expect(/<dc:source>EISSN 2790-5535<\/dc:source>/);
      await editor('medj')
        .send({ eissn: null, titleEn: 'Rejected' })
        .expect(403);
      expect(journal).toMatchObject({
        eissn: '2790-5535',
        descriptionEn: 'New scope',
      });
      await system('medj').send({ titleEn: 'Rejected' }).expect(403);
      await system('medj').send({ descriptionEn: 'Rejected' }).expect(403);
      for (const resource of ['sections', 'editorial-board']) {
        await browser
          .post(`/journals/medj/${resource}`)
          .set('x-test-user', SYSTEM_MANAGER.sub)
          .send({})
          .expect(403);
      }
    } finally {
      await app.close();
    }
  });

  describe('listEditable', () => {
    it('gives the journal manager the journals they manage, titles included', async () => {
      const rows = await service.listEditable(MANAGER);

      expect(listJournalIdsForUser).toHaveBeenCalledWith(
        'jm-1',
        ROLE_SLUGS.JOURNAL_MANAGER,
      );
      expect(rows).toEqual([
        expect.objectContaining({
          slug: 'medj',
          canEditTitles: true,
          canEditIssns: true,
          canEditDescription: true,
        }),
      ]);
      expect(journalsRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          order: { sortOrder: 'ASC' },
        }),
      );
    });

    it('gives an editor only the journals they are editor-in-chief of', async () => {
      const rows = await service.listEditable(EDITOR);

      expect(listJournalIdsForUser).toHaveBeenCalledWith(
        'ed-1',
        ROLE_SLUGS.EDITOR,
      );
      expect(rows).toEqual([
        expect.objectContaining({
          slug: 'medj',
          canEditTitles: false,
          canEditIssns: true,
          canEditDescription: true,
        }),
      ]);
    });

    it('gives an editor with no membership nothing, without reading journals', async () => {
      listJournalIdsForUser.mockResolvedValue([]);

      await expect(service.listEditable(EDITOR)).resolves.toEqual([]);
      expect(journalsRepo.find).not.toHaveBeenCalled();
    });

    it('gives a system manager ISSN access across active and inactive journals', async () => {
      journalsRepo.find.mockResolvedValue([
        journal,
        { ...journal, id: 'journal-engj', slug: 'engj', isActive: false },
      ]);

      const rows = await service.listEditable(SYSTEM_MANAGER);

      expect(rows.map((row) => row.slug)).toEqual(['medj', 'engj']);
      for (const row of rows) {
        expect(row).toMatchObject({
          canEditTitles: false,
          canEditIssns: true,
          canEditDescription: false,
        });
      }
      expect(listJournalIdsForUser).not.toHaveBeenCalled();
      expect(journalsRepo.find).toHaveBeenCalledWith({
        where: {},
        order: { sortOrder: 'ASC' },
      });
    });
  });

  describe('update', () => {
    it("lets an editor-in-chief set their journal's aims and scope", async () => {
      const saved = await service.update(EDITOR, 'medj', {
        issn: journal.issn,
        eissn: journal.eissn,
        descriptionAr: '  نشر البحوث الطبية المحكّمة  ',
        descriptionEn: '',
      });

      expect(saved).toMatchObject({
        issn: '2072-2265',
        eissn: '2789-6889',
        descriptionAr: 'نشر البحوث الطبية المحكّمة',
        descriptionEn: null,
      });
      expect(journalsRepo.update).toHaveBeenCalledWith(journal.id, {
        descriptionAr: saved.descriptionAr,
      });
    });

    it('requires ISSN permission as well as an appointment', async () => {
      const editorWithMetadataOnly: RequestUser = {
        ...EDITOR,
        permissionSlugs: [PERMISSION_SLUGS.JOURNAL_EDIT_METADATA],
      };
      await expect(
        service.update(editorWithMetadataOnly, 'medj', {
          eissn: null,
          descriptionEn: 'New',
        }),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_ISSNS_FORBIDDEN', field: 'eissn' },
      });
      expect(journalsRepo.update).not.toHaveBeenCalled();
    });

    it('lets a journal manager normalize one number and clear the other', async () => {
      await expect(
        service.update(MANAGER, 'medj', { issn: '27896854', eissn: null }),
      ).resolves.toMatchObject({ issn: '2789-6854', eissn: null });
      expect(journalsRepo.manager.transaction).toHaveBeenCalledTimes(1);
    });

    it('refuses a manager outside their managed journals', async () => {
      listJournalIdsForUser.mockResolvedValue(['journal-engj']);
      await expect(
        service.update(MANAGER, 'medj', { eissn: null }),
      ).rejects.toMatchObject({ response: { code: 'JOURNAL_OUT_OF_SCOPE' } });
      expect(journalsRepo.update).not.toHaveBeenCalled();
    });

    it('scopes a user who manages one journal and edits another', async () => {
      const both: RequestUser = {
        ...MANAGER,
        roleSlugs: [ROLE_SLUGS.JOURNAL_MANAGER, ROLE_SLUGS.EDITOR],
      };
      listJournalIdsForUser.mockImplementation((_user, role) =>
        Promise.resolve([
          role === ROLE_SLUGS.EDITOR ? journal.id : 'journal-engj',
        ]),
      );
      await expect(
        service.update(both, 'medj', { titleEn: 'New title' }),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_TITLES_FORBIDDEN' },
      });
      await expect(
        service.update(both, 'medj', { eissn: null }),
      ).resolves.toMatchObject({
        canEditIssns: true,
        eissn: null,
      });
    });

    it('lets a system manager clear one number without a journal appointment', async () => {
      await expect(
        service.update(SYSTEM_MANAGER, 'medj', { eissn: null }),
      ).resolves.toMatchObject({ issn: '2072-2265', eissn: null });
      expect(listJournalIdsForUser).not.toHaveBeenCalled();
    });

    it('rejects title, description, board and section changes from an ISSN-only system manager', async () => {
      await expect(
        service.update(SYSTEM_MANAGER, 'medj', { titleEn: 'New title' }),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_TITLES_FORBIDDEN' },
      });
      await expect(
        service.update(SYSTEM_MANAGER, 'medj', { descriptionEn: 'New scope' }),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_DESCRIPTION_FORBIDDEN' },
      });
      await expect(
        service.findEditableJournal(SYSTEM_MANAGER, 'medj'),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_OUT_OF_SCOPE' },
      });
      await expect(
        service.findManagedJournal(SYSTEM_MANAGER, 'medj'),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_OUT_OF_SCOPE' },
      });
      expect(journalsRepo.update).not.toHaveBeenCalled();
    });

    it('refuses an editor outside their own journals', async () => {
      listJournalIdsForUser.mockResolvedValue(['journal-engj']);

      await expect(
        service.update(EDITOR, 'medj', { eissn: null }),
      ).rejects.toMatchObject({ response: { code: 'JOURNAL_OUT_OF_SCOPE' } });
      expect(journalsRepo.update).not.toHaveBeenCalled();
    });

    it('keeps title changes with the journal manager', async () => {
      await expect(
        service.update(EDITOR, 'medj', {
          titleAr: 'مجلة جامعة دمشق للعلوم الطبية والصحية',
        }),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_TITLES_FORBIDDEN' },
      });
    });

    it('does not count an unchanged title sent by an editor as an edit', async () => {
      const { titleAr, titleEn } = journal;

      await expect(
        service.update(EDITOR, 'medj', {
          titleAr,
          titleEn: `${titleEn} `,
          descriptionEn: 'Peer-reviewed medical research.',
        }),
      ).resolves.toMatchObject({
        titleEn,
        descriptionEn: 'Peer-reviewed medical research.',
      });
    });

    it('lets the journal manager rename a journal', async () => {
      const saved = await service.update(MANAGER, 'medj', {
        titleAr: 'مجلة جامعة دمشق للعلوم الطبية والصحية',
      });

      expect(saved.titleAr).toBe('مجلة جامعة دمشق للعلوم الطبية والصحية');
    });

    it('refuses to blank a title', async () => {
      await expect(
        service.update(MANAGER, 'medj', { titleEn: '   ' }),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_ERROR' } });
    });

    it('refuses an ISSN with a wrong check digit', async () => {
      await expect(
        service.update(MANAGER, 'medj', { issn: '2072-2266' }),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_ISSN', field: 'issn' },
      });
    });

    it('refuses one number for both the print and the electronic edition', async () => {
      await expect(
        service.update(MANAGER, 'medj', { eissn: '2072-2265' }),
      ).rejects.toMatchObject({ response: { code: 'ISSN_DUPLICATE' } });
    });

    it('refuses an ISSN that already names another journal', async () => {
      journalsRepo.findOne.mockImplementation(({ where }: { where: unknown }) =>
        Promise.resolve(
          Array.isArray(where) ? { id: 'journal-engj', slug: 'engj' } : journal,
        ),
      );

      await expect(
        service.update(MANAGER, 'medj', { eissn: '2789-6854' }),
      ).rejects.toMatchObject({ response: { code: 'ISSN_IN_USE' } });
    });

    it('answers not found for an unknown journal', async () => {
      journalsRepo.findOne.mockResolvedValueOnce(null);

      await expect(service.update(MANAGER, 'nope', {})).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('writes nothing when nothing was sent', async () => {
      await service.update(EDITOR, 'medj', {});

      expect(journalsRepo.update).not.toHaveBeenCalled();
    });
  });
});
