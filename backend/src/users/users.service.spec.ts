import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { UsersService } from './users.service';
import { User } from '../entities/user.entity';
import { OAuthIdentity } from '../entities/oauth-identity.entity';
import {
  RoleInvitation,
  RoleInvitationStatus,
} from '../entities/role-invitation.entity';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { StaffReleaseService } from '../journals/staff-release.service';
import { RbacService } from '../rbac/rbac.service';
import { AuthService } from '../auth/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EventPublisherService } from '../messaging/event-publisher.service';
import { ROLE_SLUGS } from '../rbac/permission-slugs';
import { QueryFailedError } from 'typeorm';

describe('UsersService', () => {
  let service: UsersService;
  let getManyAndCount: jest.Mock;
  let roleInvFind: jest.Mock;
  let getEffectiveForUsers: jest.Mock;
  let getEffectiveForUser: jest.Mock;
  let findUserById: jest.Mock;
  let createUser: jest.Mock;
  let saveUser: jest.Mock;

  beforeEach(async () => {
    getEffectiveForUser = jest.fn();
    getManyAndCount = jest.fn();
    roleInvFind = jest.fn().mockResolvedValue([]);
    getEffectiveForUsers = jest.fn();
    findUserById = jest.fn();
    createUser = jest.fn();
    saveUser = jest.fn();

    const qb = {
      select: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getManyAndCount,
    };

    const usersRepo = {
      create: createUser,
      findOne: findUserById,
      save: saveUser,
      manager: {
        getRepository: () => ({
          find: jest.fn().mockResolvedValue([
            {
              userId: 'user-1',
              roleSlug: ROLE_SLUGS.REVIEWER,
              journal: {
                slug: 'econj',
                titleEn: 'Economics',
                titleAr: 'الاقتصاد',
              },
            },
          ]),
        }),
      },
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: usersRepo },
        {
          provide: getRepositoryToken(OAuthIdentity),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getRepositoryToken(RoleInvitation),
          useValue: { find: roleInvFind },
        },
        {
          // Added with the section-editor feature; this suite predates it.
          provide: JournalMembershipService,
          useValue: {},
        },
        { provide: StaffReleaseService, useValue: {} },
        {
          provide: RbacService,
          useValue: {
            getEffectiveForUsers,
            getEffectiveForUser,
            addAuthorRoleIfNone: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: AuthService,
          useValue: { revokeAllSessionsForUser: jest.fn() },
        },
        {
          provide: NotificationsService,
          useValue: {},
        },
        {
          provide: EventPublisherService,
          useValue: {},
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn() },
        },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  });

  it('listForRoleAdmin returns empty when no users match', async () => {
    getManyAndCount.mockResolvedValue([[], 0]);

    const result = await service.listForRoleAdmin({
      limit: 20,
      offset: 0,
    });

    expect(result).toEqual({ items: [], total: 0 });
    expect(roleInvFind).not.toHaveBeenCalled();
  });

  it('only returns explicitly public researcher fields by slug', async () => {
    findUserById.mockResolvedValue({
      id: 'user-1',
      profileSlug: 'researcher',
      email: 'private@example.test',
      displayName: 'Researcher',
      affiliation: 'University',
      bio: 'Research bio',
      profilePublic: true,
      orcid: '0000-0002-1825-0097',
      reviewKeywords: 'linguistics',
      reviewerAvailable: false,
      reviewerUnavailableNote: 'Private reviewer note',
      publicReviewAreas: 'Not shared',
    });

    await expect(
      service.toPublicResearcherProfileBySlug('researcher'),
    ).resolves.toEqual({
      userId: 'user-1',
      slug: 'researcher',
      displayName: 'Researcher',
      affiliation: 'University',
      bio: 'Research bio',
      orcid: '0000-0002-1825-0097',
      reviewKeywords: 'linguistics',
      reviewer: null,
      featuredPublicationIds: [],
    });
    expect(getEffectiveForUser).not.toHaveBeenCalled();
  });

  it.each([
    [[ROLE_SLUGS.REVIEWER], { areas: 'Linguistics' }],
    [[ROLE_SLUGS.AUTHOR], null],
  ])(
    'gates public review areas using the actual role %j',
    async (roleSlugs, reviewer) => {
      findUserById.mockResolvedValue({
        id: 'user-1',
        profilePublic: true,
        reviewerProfilePublic: true,
        publicReviewAreas: 'Linguistics',
      });
      getEffectiveForUser.mockResolvedValue({ roleSlugs });
      await expect(
        service.toPublicResearcherProfileBySlug('researcher'),
      ).resolves.toMatchObject({ reviewer });
    },
  );

  it('does not expose profiles unless the owner opted in', async () => {
    findUserById.mockResolvedValue({
      id: 'user-1',
      profilePublic: false,
    });

    await expect(
      service.toPublicResearcherProfileBySlug('researcher'),
    ).resolves.toBeNull();
  });

  it('retries a profile slug collision with a numeric suffix', async () => {
    const user = { id: 'user-1', displayName: 'Ada Lovelace' };
    const attemptedSlugs: string[] = [];
    createUser.mockReturnValue(user);
    saveUser.mockImplementation((candidate: { profileSlug: string }) => {
      attemptedSlugs.push(candidate.profileSlug);
      if (attemptedSlugs.length === 1) {
        throw new QueryFailedError('INSERT', [], {
          code: '23505',
          constraint: 'uq_users_profile_slug',
        });
      }
      return candidate;
    });

    await service.create({
      email: 'ada@example.test',
      passwordHash: 'hash',
      displayName: user.displayName,
    });

    expect(attemptedSlugs).toEqual(['ada-lovelace', 'ada-lovelace-2']);
  });

  it('listForRoleAdmin maps roles and pending invitations', async () => {
    const user = {
      id: 'user-1',
      email: 'a@folio.local',
      displayName: 'Author',
      affiliation: 'Dept',
      willingToReview: true,
    };
    getManyAndCount.mockResolvedValue([[user], 1]);
    getEffectiveForUsers.mockResolvedValue(
      new Map([
        [
          'user-1',
          {
            roleSlugs: [ROLE_SLUGS.AUTHOR, ROLE_SLUGS.REVIEWER],
            permissionSlugs: [],
          },
        ],
      ]),
    );
    roleInvFind.mockResolvedValue([
      {
        id: 'inv-1',
        createdAt: new Date(),
        status: RoleInvitationStatus.INVITED,
        inviteeUserId: 'user-1',
        roleSlug: ROLE_SLUGS.EDITOR,
      },
    ]);

    const result = await service.listForRoleAdmin({
      q: 'author',
      limit: 10,
      offset: 0,
    });

    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: 'user-1',
      email: 'a@folio.local',
      willingToReview: true,
      roleSlugs: [ROLE_SLUGS.AUTHOR, ROLE_SLUGS.REVIEWER],
      journalAssignments: [
        { roleSlug: ROLE_SLUGS.REVIEWER, journal: { slug: 'econj' } },
      ],
      pendingRoleInvitations: [{ id: 'inv-1', roleSlug: ROLE_SLUGS.EDITOR }],
    });
    // One batched call for the whole page, not one per row.
    expect(getEffectiveForUsers).toHaveBeenCalledTimes(1);
    expect(getEffectiveForUsers).toHaveBeenCalledWith(['user-1']);
    expect(roleInvFind).toHaveBeenCalledWith(
      expect.objectContaining({
        // jest matchers are typed as any for nested where clauses
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          roleSlug: expect.anything() as unknown,
        }),
      }),
    );
  });
});
