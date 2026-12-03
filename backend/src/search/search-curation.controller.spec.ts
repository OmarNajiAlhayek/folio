import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { Server } from 'node:http';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import type { RequestUser } from '../common/types/request-user';
import { Journal } from '../entities/journal.entity';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import { SearchCurationAccessService } from './search-curation-access.service';
import { SearchCurationController } from './search-curation.controller';
import { SearchService } from './search.service';
import { SearchSyncService } from './search-sync.service';

const SEARCH = '/editor/search';
const ARTICLE = '060cf915-0c0d-458b-be3c-b933d0032000';
const journals = [
  { id: 'j1', slug: 'engj', titleAr: 'الهندسة', titleEn: 'Engineering' },
  { id: 'j2', slug: 'medj', titleAr: 'الطب', titleEn: 'Medicine' },
];

describe('Search curation access', () => {
  let app: INestApplication;
  let server: Server;
  let user: RequestUser;
  const listJournalIdsForUser = jest.fn();
  const search = {
    isEnabled: jest.fn().mockReturnValue(true),
    getAnalytics: jest.fn().mockResolvedValue({}),
    getOverrides: jest.fn().mockResolvedValue([]),
    getSynonyms: jest.fn().mockResolvedValue([]),
    deleteSynonym: jest.fn().mockResolvedValue(undefined),
    upsertSynonym: jest.fn().mockResolvedValue({}),
    resolvePublicationLabels: jest.fn().mockResolvedValue([]),
    upsertOverride: jest.fn().mockResolvedValue({}),
  };
  const sync = {
    isReindexInProgress: jest.fn().mockReturnValue(false),
    reindex: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SearchCurationController],
      providers: [
        SearchCurationAccessService,
        PermissionsGuard,
        { provide: SearchService, useValue: search },
        { provide: SearchSyncService, useValue: sync },
        {
          provide: JournalMembershipService,
          useValue: { listJournalIdsForUser },
        },
        {
          provide: getRepositoryToken(Journal),
          useValue: {
            find: ({ where }: { where?: { id: { value: string[] } } }) =>
              where
                ? journals.filter((entry) => where.id.value.includes(entry.id))
                : journals,
          },
        },
      ],
    })
      .overrideGuard(AuthGuard('jwt'))
      .useValue({
        canActivate(ctx: ExecutionContext) {
          ctx.switchToHttp().getRequest<{ user: RequestUser }>().user = user;
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    server = app.getHttpServer() as Server;
  });

  afterAll(() => app.close());

  beforeEach(() => {
    jest.clearAllMocks();
    user = {
      sub: 'test-user',
      email: 'test@example.com',
      roleSlugs: [ROLE_SLUGS.EDITOR],
      permissionSlugs: [PERMISSION_SLUGS.SEARCH_CURATE],
    };
    listJournalIdsForUser.mockResolvedValue(['j1']);
  });

  it.each([ROLE_SLUGS.EDITOR, ROLE_SLUGS.JOURNAL_MANAGER])(
    'limits %s reads and writes to appointed journals',
    async (role) => {
      user.roleSlugs = [role];
      await request(server)
        .get(SEARCH + '/scopes')
        .expect(200, {
          canManagePlatform: false,
          journals: [journals[0]],
        });
      expect(listJournalIdsForUser).toHaveBeenCalledWith(user.sub, role);

      await request(server)
        .get(SEARCH + '/overrides?journal=engj')
        .expect(200);
      expect(search.getOverrides).toHaveBeenCalledWith('engj');
      await request(server)
        .get(SEARCH + '/overrides?journal=medj')
        .expect(403);
      await request(server)
        .get(SEARCH + '/analytics')
        .expect(403);
      expect(search.getAnalytics).not.toHaveBeenCalled();

      const body = { synonyms: ['term one', 'term two'] };
      await request(server)
        .put(SEARCH + '/synonyms/shared?journal=engj')
        .send(body)
        .expect(200);
      expect(search.upsertSynonym).toHaveBeenCalledWith('shared', body, 'engj');
      await request(server)
        .delete(SEARCH + '/synonyms/shared?journal=medj')
        .expect(403);
      expect(search.deleteSynonym).not.toHaveBeenCalled();
      await request(server)
        .post(SEARCH + '/reindex')
        .expect(403);

      listJournalIdsForUser.mockResolvedValue([]);
      await request(server)
        .get(SEARCH + '/overrides?journal=engj')
        .expect(403);
    },
  );

  it('lets a standalone system manager use the global scope and any journal', async () => {
    user.roleSlugs = [ROLE_SLUGS.SYSTEM_MANAGER];
    await request(server)
      .get(SEARCH + '/scopes')
      .expect(200, {
        canManagePlatform: true,
        journals,
      });
    await request(server)
      .get(SEARCH + '/analytics')
      .expect(200);
    expect(search.getAnalytics).toHaveBeenCalledWith(undefined);
    await request(server)
      .get(SEARCH + '/synonyms?journal=medj')
      .expect(200);
    expect(search.getSynonyms).toHaveBeenCalledWith('medj');
    await request(server)
      .post(SEARCH + '/reindex')
      .expect(202);
    expect(sync.reindex).toHaveBeenCalledTimes(1);
  });

  it('rejects users with only workflow or role administration permissions', async () => {
    user.permissionSlugs = [
      PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
      PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    ];
    await request(server)
      .get(SEARCH + '/scopes')
      .expect(403);
    await request(server)
      .post(SEARCH + '/reindex')
      .expect(403);
  });

  it('rejects an override that references a publication outside its journal', async () => {
    const response = await request(server)
      .put(SEARCH + '/overrides/test?journal=engj')
      .send({
        rule: { query: 'example', match: 'exact' },
        includes: [{ id: ARTICLE, position: 1 }],
      })
      .expect(400);
    expect(response.body).toMatchObject({
      code: 'SEARCH_ARTICLE_OUT_OF_SCOPE',
    });
    expect(search.resolvePublicationLabels).toHaveBeenCalledWith(
      [ARTICLE],
      'j1',
    );
    expect(search.upsertOverride).not.toHaveBeenCalled();
  });
});
