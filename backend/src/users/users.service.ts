import { JOURNAL_INVITATION_ROLES } from './dto/create-role-invitation.dto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Brackets,
  EntityManager,
  In,
  MoreThanOrEqual,
  Not,
  QueryFailedError,
  Repository,
} from 'typeorm';
import type { RequestUser } from '../common/types/request-user';
import { User } from '../entities/user.entity';
import { Role } from '../entities/role.entity';
import { UserRole } from '../entities/user-role.entity';
import { Journal } from '../entities/journal.entity';
import { JournalMembership } from '../entities/journal-membership.entity';
import { Notification } from '../entities/notification.entity';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { StaffReleaseService } from '../journals/staff-release.service';
import {
  OAuthIdentity,
  OAUTH_PROVIDER_ORCID,
} from '../entities/oauth-identity.entity';
import {
  RoleInvitation,
  RoleInvitationStatus,
} from '../entities/role-invitation.entity';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import {
  lockRoleHistoryUsers,
  setRoleHistoryContext,
} from '../rbac/role-history-context';
import { listRoleHistory } from './user-role-history';
import { RbacService } from '../rbac/rbac.service';
import { AuthService } from '../auth/auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NOTIFICATION_TYPE } from '../notifications/notification-types';
import {
  roleInvitationCreatedKey,
  roleRemovedNotifKey,
} from '../notifications/notification-idempotency';
import { EventPublisherService } from '../messaging/event-publisher.service';
import { generateEntityId } from '@folio/shared';
import { ROUTING_KEY } from '@folio/shared/contracts/email-events';
import type {
  RoleInvitationCreatedEvent,
  RoleRemovedEvent,
} from '@folio/shared/contracts/email-events';
import {
  roleInvitationEmailKey,
  roleRemovedEmailKey,
} from '@folio/shared/messaging/idempotency';
import { resolveEmailLocale } from '../common/email-locale';
import {
  reviewerAvailabilityView,
  utcToday,
  type ReviewerAvailabilityView,
} from '../submissions/reviewer-availability';
import { profileSlugCandidate } from './profile-slug';
import { Submission } from '../entities/submission.entity';
import { researcherPublicationsQuery } from '../submissions/researcher-publications.query';

/** A role invitation not answered within this many days stops being valid. */
export const ROLE_INVITATION_TTL_DAYS = 30;

function invitationCutoff(): Date {
  return new Date(Date.now() - ROLE_INVITATION_TTL_DAYS * 86_400_000);
}

function assertOtherAdministrativeTarget(targetId: string, actorId?: string) {
  if (actorId === targetId) {
    throw new ForbiddenException({
      message: 'Another administrator must change your roles or appointments.',
      code: 'SELF_ADMINISTRATION_FORBIDDEN',
    });
  }
}

function isProfileSlugConflict(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError: unknown = error.driverError;
  return (
    typeof driverError === 'object' &&
    driverError !== null &&
    'constraint' in driverError &&
    driverError.constraint === 'uq_users_profile_slug'
  );
}

/** Roles a manager may switch on directly; every other role needs an invitation. */
const DIRECT_ROLES: ReadonlySet<string> = new Set([
  ROLE_SLUGS.AUTHOR,
  ROLE_SLUGS.REVIEWER,
  ROLE_SLUGS.COPYEDITOR,
]);

/** Seats that make someone an assignee of a journal's papers. */
const EDITORIAL_SEAT_ROLES: readonly string[] = [
  ROLE_SLUGS.EDITOR,
  ROLE_SLUGS.JOURNAL_MANAGER,
  ROLE_SLUGS.SECTION_EDITOR,
];

/** Roles whose reach is narrowed by `journal_memberships`. */
const JOURNAL_SCOPED_ROLES: readonly string[] = [
  ROLE_SLUGS.EDITOR,
  ROLE_SLUGS.JOURNAL_MANAGER,
  ROLE_SLUGS.SECTION_EDITOR,
  ROLE_SLUGS.REVIEWER,
];

/**
 * UTC instant at which calendar day `ymd` starts for a viewer whose
 * `Date.getTimezoneOffset()` is `tzOffsetMinutes`.
 */
function localDayStartUtc(ymd: string, tzOffsetMinutes: number): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + tzOffsetMinutes * 60_000);
}

export type ReviewerCandidate = {
  id: string;
  displayName: string;
  email: string;
};

export type CopyeditorCandidate = {
  id: string;
  displayName: string;
  email: string;
};

export type PublicUserProfile = {
  id: string;
  email: string;
  displayName: string;
  profileSlug: string;
  affiliation: string | null;
  bio: string | null;
  profilePublic: boolean;
  featuredPublicationIds: string[];
  reviewerProfilePublic: boolean;
  publicReviewAreas: string | null;
  orcid: string | null;
  reviewKeywords: string | null;
  willingToReview: boolean;
  /**
   * Effective status (an "until" date in the past reads as available) plus
   * the reviewer's concurrent limit; `maxActiveReviews` null is no limit.
   */
  reviewerAvailability: ReviewerAvailabilityView & {
    maxActiveReviews: number | null;
  };
  /** `en` | `ar` when set — controls outbound email language resolution. */
  preferredLocale: string | null;
  discussionEmailsEnabled: boolean;
  emailVerified: boolean;
  /** False for ORCID-only accounts until a password is set. */
  hasPassword: boolean;
  orcidLinked: boolean;
  profileComplete: boolean;
  roles: string[];
  permissions: string[];
};

export type PublicResearcherProfile = {
  slug: string;
  displayName: string;
  affiliation: string | null;
  bio: string | null;
  orcid: string | null;
  reviewKeywords: string | null;
  reviewer: { areas: string | null } | null;
};

export type PublicResearcherProfileRecord = PublicResearcherProfile & {
  userId: string;
  featuredPublicationIds: string[];
};

export type PendingRoleInvitationJournal = {
  slug: string;
  titleEn: string;
  titleAr: string;
};

function invitationView(inv: RoleInvitation) {
  const expiresAt = new Date(
    inv.createdAt.getTime() + ROLE_INVITATION_TTL_DAYS * 86_400_000,
  );
  const expired =
    inv.status === RoleInvitationStatus.INVITED &&
    expiresAt.getTime() < Date.now();
  return {
    id: inv.id,
    roleSlug: inv.roleSlug,
    journal: inv.journal
      ? {
          slug: inv.journal.slug,
          titleEn: inv.journal.titleEn,
          titleAr: inv.journal.titleAr,
        }
      : null,
    createdAt: inv.createdAt.toISOString(),
    status: expired ? ('expired' as const) : inv.status,
    resolvedAt: expired
      ? expiresAt.toISOString()
      : (inv.resolvedAt?.toISOString() ?? null),
    cancellationReason: inv.cancellationReason ?? null,
  };
}
type RoleInvitationRecord = ReturnType<typeof invitationView>;

export type AdminUserRow = {
  id: string;
  profileSlug: string;
  email: string;
  displayName: string;
  affiliation: string | null;
  willingToReview: boolean;
  roleSlugs: string[];
  journalAssignments: {
    roleSlug: string;
    journal: PendingRoleInvitationJournal;
  }[];
  pendingRoleInvitations: RoleInvitationRecord[];
  invitationHistory: RoleInvitationRecord[];
};

export type AdminUserListResult = {
  items: AdminUserRow[];
  total: number;
};

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly usersRepo: Repository<User>,
    @InjectRepository(OAuthIdentity)
    private readonly oauthRepo: Repository<OAuthIdentity>,
    @InjectRepository(RoleInvitation)
    private readonly roleInvRepo: Repository<RoleInvitation>,
    private readonly journalMemberships: JournalMembershipService,
    private readonly staffRelease: StaffReleaseService,
    private readonly rbacService: RbacService,
    @Inject(forwardRef(() => AuthService))
    private readonly authService: AuthService,
    private readonly notifications: NotificationsService,
    private readonly eventPublisher: EventPublisherService,
    private readonly config: ConfigService,
  ) {}

  private appBaseUrl(): string {
    return (
      this.config.get<string>('APP_BASE_URL') ?? 'http://localhost:5240'
    ).replace(/\/+$/, '');
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.usersRepo.findOne({ where: { email: email.toLowerCase() } });
  }

  async findById(id: string): Promise<User | null> {
    return this.usersRepo.findOne({ where: { id } });
  }

  async findByOrcid(orcid: string): Promise<User | null> {
    return this.usersRepo.findOne({ where: { orcid } });
  }

  private async saveWithUniqueProfileSlug(user: User): Promise<User> {
    for (let suffix = 1; ; suffix += 1) {
      user.profileSlug = profileSlugCandidate(user.displayName, suffix);
      try {
        return await this.usersRepo.save(user);
      } catch (error) {
        if (!isProfileSlugConflict(error)) throw error;
      }
    }
  }

  async create(
    data: {
      email: string;
      passwordHash: string;
      displayName: string;
      affiliation?: string | null;
      orcid?: string | null;
      reviewKeywords?: string | null;
      willingToReview?: boolean;
    },
    initialSeedRoles?: string[],
  ): Promise<User> {
    const user = this.usersRepo.create({
      email: data.email.toLowerCase(),
      passwordHash: data.passwordHash,
      displayName: data.displayName,
      affiliation: data.affiliation ?? null,
      orcid: data.orcid ?? null,
      reviewKeywords: data.reviewKeywords ?? null,
      willingToReview: data.willingToReview ?? false,
    });
    const saved = await this.saveWithUniqueProfileSlug(user);
    if (initialSeedRoles) {
      await this.rbacService.assignSeedRoles(saved.id, initialSeedRoles);
    } else {
      await this.rbacService.addAuthorRoleIfNone(saved.id);
    }
    return saved;
  }

  async createOAuthUser(data: {
    email: string;
    displayName: string;
    affiliation?: string | null;
    orcid: string;
    emailVerified: boolean;
  }): Promise<User> {
    const user = this.usersRepo.create({
      email: data.email.toLowerCase(),
      passwordHash: null,
      displayName: data.displayName,
      affiliation: data.affiliation ?? null,
      orcid: data.orcid,
      reviewKeywords: null,
      willingToReview: false,
      emailVerifiedAt: data.emailVerified ? new Date() : null,
    });
    const saved = await this.saveWithUniqueProfileSlug(user);
    await this.rbacService.addAuthorRoleIfNone(saved.id);
    return saved;
  }

  /**
   * Incomplete until the account has a real display name (ORCID sign-up starts
   * from an `ORCID 0000-…` placeholder) **and** an ORCID iD. ORCID is the
   * primary identifier of every participant (Damascus University,
   * 2026-09-14): registration requires it, and this catches accounts created
   * before the rule, which the frontend holds at `/complete-profile`.
   */
  needsProfileCompletionForUser(user: User): boolean {
    return (
      !user.orcid ||
      /^ORCID \d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(user.displayName)
    );
  }

  async needsProfileCompletion(userId: string): Promise<boolean> {
    const user = await this.findById(userId);
    if (!user) return false;
    return this.needsProfileCompletionForUser(user);
  }

  /**
   * Merge researcher-profile fields (e.g. seed idempotency).
   */
  async patchResearcherProfile(
    userId: string,
    data: {
      affiliation?: string | null;
      orcid?: string | null;
      reviewKeywords?: string | null;
      willingToReview?: boolean;
      preferredLocale?: string | null;
    },
  ): Promise<void> {
    const patch: Partial<User> = {};
    if (data.affiliation !== undefined) patch.affiliation = data.affiliation;
    if (data.orcid !== undefined) patch.orcid = data.orcid;
    if (data.reviewKeywords !== undefined)
      patch.reviewKeywords = data.reviewKeywords;
    if (data.willingToReview !== undefined)
      patch.willingToReview = data.willingToReview;
    if (data.preferredLocale !== undefined)
      patch.preferredLocale = data.preferredLocale;
    if (Object.keys(patch).length === 0) return;
    await this.usersRepo.update({ id: userId }, patch);
  }

  async patchMe(
    userId: string,
    preferredLocale: 'en' | 'ar' | null | undefined,
    discussionEmailsEnabled?: boolean,
  ): Promise<PublicUserProfile> {
    if (
      preferredLocale !== undefined ||
      discussionEmailsEnabled !== undefined
    ) {
      await this.usersRepo.update(
        { id: userId },
        { preferredLocale, discussionEmailsEnabled },
      );
    }
    const profile = await this.toPublicProfile(userId);
    if (!profile) {
      throw new NotFoundException({
        message: 'User not found',
        code: 'NOT_FOUND',
      });
    }
    return profile;
  }

  /** Escape `%` and `_` for safe ILIKE patterns. */
  private escapeIlikePattern(raw: string): string {
    return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
  }

  async listForRoleAdmin(
    query: {
      q?: string;
      role?: string;
      joinedFrom?: string;
      joinedTo?: string;
      /** Viewer's `Date.getTimezoneOffset()`, so day filters follow their calendar. */
      tzOffset?: number;
      limit: number;
      offset: number;
    },
    actor?: RequestUser,
  ): Promise<AdminUserListResult> {
    const managed =
      actor &&
      !actor.permissionSlugs.includes(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
        ? await this.journalMemberships.listJournalIdsForUser(
            actor.sub,
            ROLE_SLUGS.JOURNAL_MANAGER,
          )
        : null;
    if (managed?.length === 0) return { items: [], total: 0 };
    const tz = query.tzOffset ?? 0;
    const qb = this.usersRepo
      .createQueryBuilder('u')
      .select([
        'u.id',
        'u.profileSlug',
        'u.email',
        'u.displayName',
        'u.affiliation',
        'u.willingToReview',
      ])
      .orderBy('u.display_name', 'ASC')
      .addOrderBy('u.email', 'ASC')
      .skip(query.offset)
      .take(query.limit);

    if (query.q) {
      // The folded branch is what makes `احمد` find `أحمد` and `هندسه` find
      // `هندسة`. Postgres folds both sides with the same function — folding the
      // query in TypeScript instead would be a second implementation that has to
      // agree on every input. The gin_trgm_ops index on search_normalized serves
      // the ILIKE.
      //
      // Two details this depends on:
      //  - the wildcards are concatenated *after* folding, because the fold
      //    strips non-alphanumerics and would eat a `%` wrapped around it;
      //  - that same stripping removes `%` and `_` from the query, so no ILIKE
      //    metacharacter can survive into the pattern;
      //  - a query that folds away to nothing (`@`, `...`) is skipped, or the
      //    pattern would collapse to '%%' and match every user.
      //
      // The raw branches are kept so this is strictly a superset of the old
      // behaviour: substrings the fold discards, like part of an email address,
      // still match the way they always did.
      const pattern = `%${this.escapeIlikePattern(query.q)}%`;
      qb.andWhere(
        new Brackets((sub) => {
          sub
            .where(
              `(folio_normalize_search(:q) <> ''
                AND u.search_normalized ILIKE '%' || folio_normalize_search(:q) || '%')`,
              { q: query.q },
            )
            .orWhere('u.email ILIKE :pattern', { pattern })
            .orWhere('u.display_name ILIKE :pattern', { pattern });
        }),
      );
    }

    if (managed) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM journal_memberships m WHERE m.user_id = u.id AND m.journal_id IN (:...managed)' +
          (query.role ? ' AND m.role_slug = :role' : '') +
          ')',
        { managed, role: query.role },
      );
    } else if (query.role) {
      qb.andWhere(
        `u.id IN (
          SELECT ur.user_id FROM user_roles ur
          INNER JOIN roles r ON r.id = ur.role_id
          WHERE r.slug = :roleSlug
        )`,
        { roleSlug: query.role },
      );
    }

    if (query.joinedFrom) {
      qb.andWhere('u.created_at >= :joinedFrom', {
        joinedFrom: localDayStartUtc(query.joinedFrom, tz),
      });
    }

    if (query.joinedTo) {
      const endOfDay = new Date(
        localDayStartUtc(query.joinedTo, tz).getTime() + 86_400_000 - 1,
      );
      qb.andWhere('u.created_at <= :joinedTo', { joinedTo: endOfDay });
    }

    const [users, total] = await qb.getManyAndCount();
    if (users.length === 0) {
      return { items: [], total };
    }

    const userIds = users.map((u) => u.id);
    const seats = await this.usersRepo.manager
      .getRepository(JournalMembership)
      .find({
        where: {
          userId: In(userIds),
          ...(managed ? { journalId: In(managed) } : {}),
        },
        relations: { journal: true },
        select: {
          userId: true,
          roleSlug: true,
          journal: { slug: true, titleEn: true, titleAr: true },
        },
        order: { journal: { slug: 'ASC' } },
      });
    const assignments = new Map<string, AdminUserRow['journalAssignments']>();
    for (const { userId, roleSlug, journal } of seats) {
      const list = assignments.get(userId) ?? [];
      list.push({
        roleSlug,
        journal: {
          slug: journal.slug,
          titleEn: journal.titleEn,
          titleAr: journal.titleAr,
        },
      });
      assignments.set(userId, list);
    }
    if (managed) {
      return {
        total,
        items: users.map((u) => ({
          id: u.id,
          profileSlug: u.profileSlug,
          email: u.email,
          displayName: u.displayName,
          affiliation: u.affiliation,
          willingToReview: u.willingToReview,
          roleSlugs: [
            ...new Set((assignments.get(u.id) ?? []).map((m) => m.roleSlug)),
          ],
          journalAssignments: assignments.get(u.id) ?? [],
          pendingRoleInvitations: [],
          invitationHistory: [],
        })),
      };
    }
    const invitations = await this.roleInvRepo.find({
      where: {
        inviteeUserId: In(userIds),
        roleSlug: In(JOURNAL_INVITATION_ROLES),
      },
      relations: ['journal'],
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    const pending = new Map<string, RoleInvitationRecord[]>();
    const history = new Map<string, RoleInvitationRecord[]>();
    for (const invitation of invitations) {
      const view = invitationView(invitation);
      const group =
        view.status === RoleInvitationStatus.INVITED ? pending : history;
      const list = group.get(invitation.inviteeUserId) ?? [];
      list.push(view);
      group.set(invitation.inviteeUserId, list);
    }

    // One query for the whole page. This used to be a `Promise.all` of
    // per-user lookups — twenty rows meant twenty queries, each joining three
    // levels of relations.
    const rolesByUser = await this.rbacService.getEffectiveForUsers(userIds);
    const roleResults = userIds.map(
      (id) => rolesByUser.get(id) ?? { roleSlugs: [], permissionSlugs: [] },
    );

    const items: AdminUserRow[] = users.map((u, i) => ({
      id: u.id,
      profileSlug: u.profileSlug,
      email: u.email,
      displayName: u.displayName,
      affiliation: u.affiliation,
      willingToReview: u.willingToReview,
      roleSlugs: roleResults[i]?.roleSlugs ?? [],
      journalAssignments: assignments.get(u.id) ?? [],
      pendingRoleInvitations: pending.get(u.id) ?? [],
      invitationHistory: history.get(u.id) ?? [],
    }));

    return { items, total };
  }

  async listReviewerCandidates(): Promise<ReviewerCandidate[]> {
    const ids = await this.rbacService.listUserIdsWithPermission(
      PERMISSION_SLUGS.REVIEW_SUBMIT,
    );
    if (ids.length === 0) {
      return [];
    }
    const users = await this.usersRepo.find({
      where: { id: In(ids), willingToReview: true },
      select: ['id', 'displayName', 'email'],
      order: { displayName: 'ASC', email: 'ASC' },
    });
    return users.map((u) => ({
      id: u.id,
      displayName: u.displayName,
      email: u.email,
    }));
  }

  async listCopyeditorCandidates(): Promise<CopyeditorCandidate[]> {
    const ids = await this.rbacService.listUserIdsWithPermission(
      PERMISSION_SLUGS.COPYEDIT_SUBMIT_NOTE,
    );
    if (ids.length === 0) {
      return [];
    }
    const users = await this.usersRepo.find({
      where: { id: In(ids) },
      select: ['id', 'displayName', 'email'],
      order: { displayName: 'ASC', email: 'ASC' },
    });
    return users.map((u) => ({
      id: u.id,
      displayName: u.displayName,
      email: u.email,
    }));
  }

  async toPublicProfile(userId: string): Promise<PublicUserProfile | null> {
    const user = await this.findById(userId);
    if (!user) return null;
    const { roleSlugs, permissionSlugs } =
      await this.rbacService.getEffectiveForUser(userId);
    const orcidLinked = await this.oauthRepo.exists({
      where: { userId, provider: OAUTH_PROVIDER_ORCID },
    });
    const profileComplete = !this.needsProfileCompletionForUser(user);
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      profileSlug: user.profileSlug,
      affiliation: user.affiliation,
      bio: user.bio,
      profilePublic: user.profilePublic,
      featuredPublicationIds: user.featuredPublicationIds ?? [],
      reviewerProfilePublic: user.reviewerProfilePublic ?? false,
      publicReviewAreas: user.publicReviewAreas ?? null,
      orcid: user.orcid,
      reviewKeywords: user.reviewKeywords,
      willingToReview: user.willingToReview,
      reviewerAvailability: {
        ...reviewerAvailabilityView(user, utcToday()),
        maxActiveReviews: user.reviewerMaxActiveReviews,
      },
      preferredLocale: user.preferredLocale,
      discussionEmailsEnabled: user.discussionEmailsEnabled,
      emailVerified: user.emailVerifiedAt != null,
      hasPassword: user.passwordHash != null,
      orcidLinked,
      profileComplete,
      roles: roleSlugs,
      permissions: permissionSlugs,
    };
  }

  async toPublicResearcherProfileBySlug(
    slug: string,
  ): Promise<PublicResearcherProfileRecord | null> {
    const user = await this.usersRepo.findOne({
      where: { profileSlug: slug, profilePublic: true },
    });
    if (!user || !user.profilePublic) return null;
    const reviewerRoles = user.reviewerProfilePublic
      ? (await this.rbacService.getEffectiveForUser(user.id)).roleSlugs
      : [];
    return {
      userId: user.id,
      slug: user.profileSlug,
      displayName: user.displayName,
      affiliation: user.affiliation,
      bio: user.bio,
      orcid: user.orcid,
      reviewKeywords: user.reviewKeywords,
      reviewer: reviewerRoles.includes(ROLE_SLUGS.REVIEWER)
        ? { areas: user.publicReviewAreas }
        : null,
      featuredPublicationIds: user.featuredPublicationIds ?? [],
    };
  }

  async patchMyResearcherProfile(
    userId: string,
    data: {
      displayName?: string;
      affiliation?: string | null;
      bio?: string | null;
      profilePublic?: boolean;
      featuredPublicationIds?: string[];
      reviewerProfilePublic?: boolean;
      publicReviewAreas?: string | null;
      orcid?: string | null;
      reviewKeywords?: string | null;
      willingToReview?: boolean;
      reviewerAvailable?: boolean;
      reviewerUnavailableUntil?: string | null;
      reviewerUnavailableNote?: string | null;
      reviewerMaxActiveReviews?: number | null;
    },
  ): Promise<PublicUserProfile> {
    const user = await this.findById(userId);
    if (!user) {
      throw new NotFoundException({
        message: 'User not found',
        code: 'NOT_FOUND',
      });
    }
    const patch: Partial<User> = {};
    if (data.displayName !== undefined) {
      const name = data.displayName.trim();
      if (name.length < 1) {
        throw new BadRequestException({
          message: 'Display name is required',
          code: 'VALIDATION_ERROR',
        });
      }
      patch.displayName = name;
    }
    if (data.affiliation !== undefined) patch.affiliation = data.affiliation;
    if (data.bio !== undefined) patch.bio = data.bio;
    if (data.profilePublic !== undefined)
      patch.profilePublic = data.profilePublic;
    if (typeof data.reviewerProfilePublic === 'boolean')
      patch.reviewerProfilePublic = data.reviewerProfilePublic;
    if (data.publicReviewAreas !== undefined)
      patch.publicReviewAreas = data.publicReviewAreas?.trim() || null;
    if (data.featuredPublicationIds) {
      const ids = data.featuredPublicationIds.map((id) => id.toLowerCase());
      if (ids.length > 0) {
        const eligibleCount = await researcherPublicationsQuery(
          this.usersRepo.manager.getRepository(Submission),
          userId,
        )
          .andWhere('s.id IN (:...ids)', { ids })
          .getCount();
        if (eligibleCount !== ids.length || ids.length > 3) {
          throw new BadRequestException({
            message: 'Choose up to three of your published articles.',
            code: 'VALIDATION_ERROR',
          });
        }
      }
      patch.featuredPublicationIds = ids;
    }
    // Set or corrected, never cleared: every account keeps an ORCID iD.
    if (typeof data.orcid === 'string' && data.orcid !== user.orcid) {
      const verified = await this.oauthRepo.exists({
        where: { userId, provider: OAUTH_PROVIDER_ORCID },
      });
      if (verified) {
        throw new ConflictException({
          message:
            'Your ORCID iD is verified through ORCID sign-in. Unlink ORCID sign-in before entering a different iD.',
          code: 'ORCID_VERIFIED',
        });
      }
      const holder = await this.findByOrcid(data.orcid);
      if (holder && holder.id !== userId) {
        throw new ConflictException({
          message: 'This ORCID iD is already linked to another account',
          code: 'ORCID_ALREADY_LINKED',
        });
      }
      patch.orcid = data.orcid;
    }
    if (data.reviewKeywords !== undefined)
      patch.reviewKeywords = data.reviewKeywords;
    if (data.willingToReview !== undefined)
      patch.willingToReview = data.willingToReview;
    Object.assign(patch, this.reviewerAvailabilityPatch(data));
    if (Object.keys(patch).length > 0) {
      await this.usersRepo.update({ id: userId }, patch);
    }
    const profile = await this.toPublicProfile(userId);
    if (!profile) {
      throw new NotFoundException({
        message: 'User not found',
        code: 'NOT_FOUND',
      });
    }
    return profile;
  }

  /**
   * Going available clears the absence details, so a stale "until" date or
   * note never resurfaces the next time the reviewer steps away.
   */
  private reviewerAvailabilityPatch(data: {
    reviewerAvailable?: boolean;
    reviewerUnavailableUntil?: string | null;
    reviewerUnavailableNote?: string | null;
    reviewerMaxActiveReviews?: number | null;
  }): Partial<User> {
    const patch: Partial<User> = {};
    if (data.reviewerMaxActiveReviews !== undefined) {
      patch.reviewerMaxActiveReviews = data.reviewerMaxActiveReviews;
    }
    if (data.reviewerAvailable === true) {
      patch.reviewerAvailable = true;
      patch.reviewerUnavailableUntil = null;
      patch.reviewerUnavailableNote = null;
      return patch;
    }
    if (data.reviewerAvailable === false) {
      patch.reviewerAvailable = false;
    }
    if (data.reviewerUnavailableUntil !== undefined) {
      const until = data.reviewerUnavailableUntil;
      if (until !== null && until <= utcToday()) {
        throw new BadRequestException({
          message: 'The return date must be after today',
          code: 'VALIDATION_ERROR',
        });
      }
      patch.reviewerUnavailableUntil = until;
    }
    if (data.reviewerUnavailableNote !== undefined) {
      patch.reviewerUnavailableNote =
        data.reviewerUnavailableNote?.trim() || null;
    }
    return patch;
  }

  async markEmailVerified(userId: string): Promise<void> {
    await this.usersRepo.update(
      { id: userId },
      { emailVerifiedAt: new Date() },
    );
  }

  async clearEmailVerified(userId: string): Promise<void> {
    await this.usersRepo.update({ id: userId }, { emailVerifiedAt: null });
  }

  async updatePasswordHash(
    userId: string,
    passwordHash: string,
    expectedPasswordHash?: string,
  ): Promise<boolean> {
    const criteria =
      expectedPasswordHash === undefined
        ? { id: userId }
        : { id: userId, passwordHash: expectedPasswordHash };
    const result = await this.usersRepo.update(criteria, { passwordHash });
    return result.affected === 1;
  }

  isEmailVerified(user: User): boolean {
    return user.emailVerifiedAt != null;
  }

  /** HTTP callers supply the acting administrator. */
  async getRoleHistory(profileSlug: string, cursor?: string) {
    const user = await this.usersRepo.findOne({
      where: { profileSlug },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException({
        message: 'User not found',
        code: 'NOT_FOUND',
      });
    }
    return listRoleHistory(this.usersRepo.manager, user.id, cursor);
  }

  async setRolesForUser(
    targetUserId: string,
    roleSlugs: string[],
    actorUserId?: string,
  ): Promise<PublicUserProfile> {
    return this.applyRoleChange(targetUserId, () => roleSlugs, actorUserId);
  }

  private async applyRoleChange(
    targetUserId: string,
    chooseRoles: (current: readonly string[]) => string[],
    actorUserId?: string,
  ): Promise<PublicUserProfile> {
    assertOtherAdministrativeTarget(targetUserId, actorUserId);
    const target = await this.findById(targetUserId);
    if (!target) {
      throw new NotFoundException({
        message: 'User not found',
        code: 'NOT_FOUND',
      });
    }
    const { rolesBefore, rolesAfter, removedScoped } =
      await this.usersRepo.manager.transaction(async (em) => {
        await lockRoleHistoryUsers(em, [targetUserId]);
        const before = await this.rbacService.getEffectiveForUser(
          targetUserId,
          em,
        );
        const unique = [...new Set(chooseRoles(before.roleSlugs))];

        if (
          unique.includes(ROLE_SLUGS.SYSTEM_MANAGER) !==
          before.roleSlugs.includes(ROLE_SLUGS.SYSTEM_MANAGER)
        ) {
          throw new ForbiddenException({
            message: 'Platform administrators require independent provisioning',
            code: 'FORBIDDEN',
          });
        }
        const added = unique.filter((slug) => !before.roleSlugs.includes(slug));
        const removedScoped = before.roleSlugs.filter(
          (slug) =>
            !unique.includes(slug) && JOURNAL_SCOPED_ROLES.includes(slug),
        );
        const hadEditor = before.roleSlugs.includes(ROLE_SLUGS.EDITOR);
        const willHaveEditor = unique.includes(ROLE_SLUGS.EDITOR);
        if (!hadEditor && willHaveEditor) {
          throw new BadRequestException({
            message:
              'Adding the editor role requires an invitation. Use POST /users/:id/role-invitations with {"roleSlug":"editor"}; the user accepts in the app.',
            code: 'VALIDATION_ERROR',
          });
        }
        if (hadEditor && !willHaveEditor) {
          const n = await this.rbacService.countUsersWithRoleSlug(
            ROLE_SLUGS.EDITOR,
            em,
          );
          if (n <= 1) {
            throw new BadRequestException({
              message: 'Cannot remove the last editor',
              code: 'VALIDATION_ERROR',
            });
          }
        }

        const hadJournalManager = before.roleSlugs.includes(
          ROLE_SLUGS.JOURNAL_MANAGER,
        );
        const willHaveJournalManager = unique.includes(
          ROLE_SLUGS.JOURNAL_MANAGER,
        );
        if (!hadJournalManager && willHaveJournalManager) {
          throw new BadRequestException({
            message:
              'Adding the journal_manager role requires an invitation. Use POST /users/:id/role-invitations with {"roleSlug":"journal_manager"}; the user accepts in the app.',
            code: 'VALIDATION_ERROR',
          });
        }
        if (hadJournalManager && !willHaveJournalManager) {
          throw new ForbiddenException({
            message:
              'Appoint a replacement on the journal before ending a manager appointment',
            code: 'JOURNAL_MANAGER_HANDOVER_REQUIRED',
          });
        }
        // Anything else that is not a plain direct role (today: section_editor)
        // is invitation-only too, so it cannot be granted without the user's say.
        const needsInvite = added.find((slug) => !DIRECT_ROLES.has(slug));
        if (needsInvite) {
          throw new BadRequestException({
            message: `Adding the ${needsInvite} role requires an invitation. Use POST /users/:id/role-invitations with {"roleSlug":"${needsInvite}"}; the user accepts in the app.`,
            code: 'VALIDATION_ERROR',
          });
        }
        if (
          actorUserId &&
          removedScoped.length > 0 &&
          !(
            await this.rbacService.getEffectiveForUser(actorUserId, em)
          ).permissionSlugs.includes(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
        ) {
          await this.assertRemovalWithinActorJournals(
            actorUserId,
            targetUserId,
            removedScoped,
            em,
          );
        }

        await setRoleHistoryContext(
          em,
          actorUserId ? 'admin' : 'system',
          actorUserId,
        );
        const { before: rolesBefore, after: rolesAfter } =
          await this.rbacService.assignRoles(targetUserId, unique, em);
        // A role that is gone takes its journal scope with it; otherwise the old
        // scope would reappear if the role were granted again.
        await this.journalMemberships.removeRoleMemberships(
          targetUserId,
          removedScoped,
          em,
        );
        return { rolesBefore, rolesAfter, removedScoped };
      });
    // They no longer serve these journals: stop routing and mailing their
    // papers to them, and hand any paper left without an assignee onward.
    const lostEditorialSeat = removedScoped.some((slug) =>
      EDITORIAL_SEAT_ROLES.includes(slug),
    );
    if (lostEditorialSeat) {
      await this.staffRelease.releaseUserFromAllJournals(
        targetUserId,
        actorUserId ?? targetUserId,
      );
    }
    // Sessions carry the old role claims, so they only need to go when the
    // role set actually changed.
    const changed =
      [...rolesBefore.roleSlugs].sort().join('|') !==
      [...rolesAfter.roleSlugs].sort().join('|');
    if (changed) {
      await this.authService.revokeAllSessionsForUser(targetUserId);
    }
    const removed = rolesBefore.roleSlugs.filter(
      (slug) => !rolesAfter.roleSlugs.includes(slug),
    );
    if (actorUserId && removed.length > 0) {
      await this.notifyRolesRemoved(actorUserId, target, removed);
    }
    const profile = await this.toPublicProfile(targetUserId);
    if (!profile) {
      throw new NotFoundException({
        message: 'User not found',
        code: 'NOT_FOUND',
      });
    }
    return profile;
  }

  /**
   * In-app notification (one per role) and one email listing every role that
   * was removed. The role change is already saved, so a failure here is logged
   * instead of failing the request.
   */
  private async notifyRolesRemoved(
    actorUserId: string,
    target: User,
    removedRoles: string[],
  ): Promise<void> {
    try {
      const actor = await this.findById(actorUserId);
      const removedByDisplayName = actor?.displayName ?? 'Journal manager';
      const removalId = generateEntityId();
      const emailLocale = resolveEmailLocale({
        recipientPreferred: target.preferredLocale,
        siteDefault: this.config.get<string>('DEFAULT_EMAIL_LOCALE', 'en'),
      });
      const payload: RoleRemovedEvent = {
        type: 'RoleRemoved',
        occurredAt: new Date().toISOString(),
        idempotencyKey: roleRemovedEmailKey(removalId),
        removalId,
        roleSlugs: removedRoles,
        emailLocale,
        user: {
          id: target.id,
          email: target.email,
          displayName: target.displayName,
        },
        removedBy: { id: actorUserId, displayName: removedByDisplayName },
        loginUrl: `${this.appBaseUrl()}/login`,
      };
      const created: NonNullable<
        Awaited<ReturnType<NotificationsService['createIfAbsent']>>
      >[] = [];
      await this.roleInvRepo.manager.transaction(async (em) => {
        await this.eventPublisher.enqueue(
          ROUTING_KEY.roleInvitation,
          payload as unknown as Record<string, unknown>,
          em,
        );
        for (const roleSlug of removedRoles) {
          const notification = await this.notifications.createIfAbsent(
            {
              userId: target.id,
              type: NOTIFICATION_TYPE.ROLE_REMOVED,
              params: { removedByDisplayName, role: roleSlug },
              href: '/dashboard',
              idempotencyKey: roleRemovedNotifKey(removalId, roleSlug),
            },
            em,
          );
          if (notification) created.push(notification);
        }
      });
      if (created.length > 0) this.notifications.emitCreated(created);
    } catch (err) {
      this.logger.error(
        `role-removed notification failed for ${target.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * A journal manager may take a journal-scoped role away only from someone
   * whose seats are all on journals the manager runs. Otherwise a manager of
   * one journal could strip an editor or reviewer of another.
   */
  private async assertRemovalWithinActorJournals(
    actorUserId: string,
    targetUserId: string,
    roleSlugs: string[],
    em: EntityManager,
  ): Promise<void> {
    const actorIds = new Set(
      await this.journalMemberships.listJournalIdsForUser(
        actorUserId,
        ROLE_SLUGS.JOURNAL_MANAGER,
        em,
      ),
    );
    for (const roleSlug of roleSlugs) {
      const targetIds = await this.journalMemberships.listJournalIdsForUser(
        targetUserId,
        roleSlug,
        em,
      );
      if (targetIds.some((id) => !actorIds.has(id))) {
        throw new ForbiddenException({
          message: `This user holds the ${roleSlug} role on a journal you do not manage, so you cannot remove it.`,
          code: 'JOURNAL_OUT_OF_SCOPE',
        });
      }
    }
  }

  /**
   * Grants and revokes individual roles against the roles the user holds now,
   * not a list the caller read earlier. `roleSlugs` (replace the whole set) is
   * still accepted for older callers.
   */
  async changeRolesForUser(
    targetUserId: string,
    change: { roleSlugs?: string[]; add?: string[]; remove?: string[] },
    actorUserId?: string,
  ): Promise<PublicUserProfile> {
    const { roleSlugs, add, remove } = change;
    const incremental = add !== undefined || remove !== undefined;
    if ((roleSlugs !== undefined) === incremental) {
      throw new BadRequestException({
        message: 'Send either roleSlugs, or add and/or remove',
        code: 'VALIDATION_ERROR',
      });
    }
    if (roleSlugs !== undefined) {
      return this.setRolesForUser(targetUserId, roleSlugs, actorUserId);
    }
    const addSet = new Set(add ?? []);
    const removeSet = new Set(remove ?? []);
    if ([...addSet].some((slug) => removeSet.has(slug))) {
      throw new BadRequestException({
        message: 'A role cannot be added and removed in the same request',
        code: 'VALIDATION_ERROR',
      });
    }
    return this.applyRoleChange(
      targetUserId,
      (current) => {
        const next = new Set(current);
        for (const slug of removeSet) next.delete(slug);
        for (const slug of addSet) next.add(slug);
        next.add(ROLE_SLUGS.AUTHOR);
        return [...next];
      },
      actorUserId,
    );
  }

  async createRoleInvitation(
    actorUserId: string,
    targetUserId: string,
    roleSlug: string,
    journalSlug: string,
  ): Promise<RoleInvitation> {
    if (!JOURNAL_INVITATION_ROLES.some((role) => role === roleSlug)) {
      throw new BadRequestException({
        message: 'Unsupported journal appointment role',
        code: 'VALIDATION_ERROR',
      });
    }
    assertOtherAdministrativeTarget(targetUserId, actorUserId);
    const trimmedSlug = journalSlug.trim();
    if (!trimmedSlug) {
      throw new BadRequestException({
        message: 'Select a target journal for this invitation',
        code: 'VALIDATION_ERROR',
      });
    }
    const invitedBy = await this.findById(actorUserId);
    let pendingNotification: Awaited<
      ReturnType<NotificationsService['createIfAbsent']>
    > = null;
    const saved = await this.roleInvRepo.manager.transaction(async (em) => {
      await this.assertRoleInvitationSponsor(em, actorUserId);
      const journal = await em.getRepository(Journal).findOne({
        where: { slug: trimmedSlug, isActive: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!journal) {
        throw new BadRequestException({
          message: 'Select an active target journal',
          code: 'VALIDATION_ERROR',
        });
      }
      const target = await em.getRepository(User).findOne({
        where: { id: targetUserId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!target) {
        throw new NotFoundException({
          message: 'User not found',
          code: 'NOT_FOUND',
        });
      }
      const memberships = em.getRepository(JournalMembership);
      if (
        await memberships.existsBy({
          userId: targetUserId,
          journalId: journal.id,
          roleSlug,
        })
      ) {
        throw new BadRequestException({
          message: `User already holds the ${roleSlug} role on ${journal.titleEn}`,
          code: 'VALIDATION_ERROR',
        });
      }
      if (roleSlug === ROLE_SLUGS.EDITOR) {
        const occupied = await memberships.findOneBy({
          journalId: journal.id,
          roleSlug: ROLE_SLUGS.EDITOR,
        });
        if (occupied && occupied.userId !== targetUserId) {
          throw new ConflictException({
            message: 'This journal already has an editor-in-chief',
            code: 'JOURNAL_ROLE_TAKEN',
          });
        }
      }
      const roleInvRepo = em.getRepository(RoleInvitation);
      const pending = await roleInvRepo.findOne({
        where: {
          inviteeUserId: targetUserId,
          roleSlug,
          journalId: journal.id,
          status: RoleInvitationStatus.INVITED,
          createdAt: MoreThanOrEqual(invitationCutoff()),
        },
      });
      if (pending) {
        throw new BadRequestException({
          message: `A pending ${roleSlug} invitation for ${journal.titleEn} already exists for this user`,
          code: 'VALIDATION_ERROR',
        });
      }
      const row = roleInvRepo.create({
        inviteeUserId: targetUserId,
        invitedByUserId: actorUserId,
        roleSlug,
        journalId: journal.id,
        status: RoleInvitationStatus.INVITED,
        resolvedAt: null,
      });
      const invitation = await roleInvRepo.save(row);
      pendingNotification = await this.enqueueRoleInvitationEmail(
        {
          invitation,
          invitee: target,
          invitedByDisplayName: invitedBy?.displayName ?? 'System manager',
          journal: {
            slug: journal.slug,
            titleEn: journal.titleEn,
            titleAr: journal.titleAr,
          },
        },
        em,
      );
      return invitation;
    });
    if (pendingNotification) {
      this.notifications.emitCreated([pendingNotification]);
    }
    return saved;
  }

  private async assertRoleInvitationSponsor(
    em: EntityManager,
    userId: string,
  ): Promise<void> {
    const authorized = await em.getRepository(UserRole).existsBy({
      userId,
      role: {
        rolePermissions: {
          permission: { slug: PERMISSION_SLUGS.USERS_MANAGE_ROLES },
        },
      },
    });
    if (!authorized) {
      throw new ForbiddenException({
        message: 'The inviter does not currently manage roles',
        code: 'FORBIDDEN',
      });
    }
  }

  private async enqueueRoleInvitationEmail(
    args: {
      invitation: RoleInvitation;
      invitee: User;
      invitedByDisplayName: string;
      journal: PendingRoleInvitationJournal;
    },
    em: EntityManager,
  ): Promise<Awaited<ReturnType<NotificationsService['createIfAbsent']>>> {
    const { invitation, invitee, invitedByDisplayName, journal } = args;
    if (!invitee.email) {
      throw new InternalServerErrorException({
        message: 'Invitee email not found',
        code: 'INTERNAL_ERROR',
      });
    }
    const siteDefault = this.config.get<string>('DEFAULT_EMAIL_LOCALE', 'en');
    const emailLocale = resolveEmailLocale({
      recipientPreferred: invitee.preferredLocale,
      siteDefault,
    });
    const payload: RoleInvitationCreatedEvent = {
      type: 'RoleInvitationCreated',
      occurredAt: new Date().toISOString(),
      idempotencyKey: roleInvitationEmailKey(invitation.id),
      invitationId: invitation.id,
      roleSlug: invitation.roleSlug,
      journal,
      emailLocale,
      invitee: {
        id: invitee.id,
        email: invitee.email,
        displayName: invitee.displayName,
      },
      invitedBy: {
        id: invitation.invitedByUserId,
        displayName: invitedByDisplayName,
      },
      dashboardUrl: `${this.appBaseUrl()}/dashboard`,
    };
    await this.eventPublisher.enqueue(
      ROUTING_KEY.roleInvitation,
      payload as unknown as Record<string, unknown>,
      em,
    );
    return this.notifications.createIfAbsent(
      {
        userId: invitee.id,
        type: NOTIFICATION_TYPE.ROLE_INVITATION_CREATED,
        params: {
          invitedByDisplayName,
          roleSlug: invitation.roleSlug,
          journalSlug: journal.slug,
          journalTitleEn: journal.titleEn,
          journalTitleAr: journal.titleAr,
        },
        href: '/dashboard',
        idempotencyKey: roleInvitationCreatedKey(invitation.id),
      },
      em,
    );
  }

  async listMyRoleInvitations(inviteeUserId: string, includeHistory = false) {
    const rows = await this.roleInvRepo.find({
      where: {
        inviteeUserId,
        ...(includeHistory
          ? {}
          : {
              status: RoleInvitationStatus.INVITED,
              createdAt: MoreThanOrEqual(invitationCutoff()),
            }),
      },
      relations: ['invitedBy', 'journal'],
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    return rows.map((r) => ({
      ...invitationView(r),
      invitedBy: {
        displayName: r.invitedBy.displayName,
        email: r.invitedBy.email,
      },
    }));
  }

  async acceptRoleInvitation(
    inviteeUserId: string,
    invitationId: string,
  ): Promise<PublicUserProfile> {
    await this.resolveRoleInvitation(
      inviteeUserId,
      invitationId,
      RoleInvitationStatus.ACCEPTED,
    );
    const profile = await this.toPublicProfile(inviteeUserId);
    if (!profile) {
      throw new NotFoundException({
        message: 'User not found',
        code: 'NOT_FOUND',
      });
    }
    return profile;
  }

  /** Withdraws a pending invitation so the manager can re-invite or move on. */
  async cancelRoleInvitation(
    targetUserId: string,
    invitationId: string,
    actorUserId: string,
  ): Promise<{ ok: true }> {
    assertOtherAdministrativeTarget(targetUserId, actorUserId);
    await this.resolveRoleInvitation(
      targetUserId,
      invitationId,
      RoleInvitationStatus.CANCELLED,
    );
    return { ok: true };
  }

  async declineRoleInvitation(
    inviteeUserId: string,
    invitationId: string,
  ): Promise<{ ok: true }> {
    await this.resolveRoleInvitation(
      inviteeUserId,
      invitationId,
      RoleInvitationStatus.DECLINED,
    );
    return { ok: true };
  }

  private async resolveRoleInvitation(
    inviteeUserId: string,
    invitationId: string,
    status:
      | RoleInvitationStatus.ACCEPTED
      | RoleInvitationStatus.CANCELLED
      | RoleInvitationStatus.DECLINED,
  ): Promise<void> {
    const notifications = await this.roleInvRepo.manager.transaction(
      async (em) => {
        const invitations = em.getRepository(RoleInvitation);
        // Every editor decision takes the journal lock before locking any invitation.
        // Competing acceptances can then cancel each other's rows without a deadlock.
        const candidate = await invitations.findOne({
          where: { id: invitationId, inviteeUserId },
        });
        if (candidate?.roleSlug === ROLE_SLUGS.EDITOR && candidate.journalId) {
          await em.getRepository(Journal).findOne({
            where: { id: candidate.journalId },
            lock: { mode: 'pessimistic_write' },
          });
        }
        let created: Awaited<
          ReturnType<NotificationsService['createManyIfAbsent']>
        > = [];
        const inv = await invitations.findOne({
          where: { id: invitationId, inviteeUserId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!inv) {
          throw new NotFoundException({
            message: 'Invitation not found',
            code: 'NOT_FOUND',
          });
        }
        if (inv.status !== RoleInvitationStatus.INVITED) {
          throw new BadRequestException({
            message: 'Invitation is not pending',
            code:
              inv.cancellationReason === 'position_filled'
                ? 'INVITATION_POSITION_FILLED'
                : 'INVITATION_RESOLVED',
          });
        }
        if (inv.createdAt < invitationCutoff()) {
          throw new BadRequestException({
            message: 'This invitation has expired',
            code: 'INVITATION_EXPIRED',
          });
        }
        if (status === RoleInvitationStatus.ACCEPTED) {
          assertOtherAdministrativeTarget(inviteeUserId, inv.invitedByUserId);
          const grants = em.getRepository(UserRole);
          await this.assertRoleInvitationSponsor(em, inv.invitedByUserId);
          if (!inv.journalId) {
            throw new BadRequestException({
              message:
                'This invitation does not specify a target journal; ask an administrator to issue a journal-scoped invitation',
              code: 'INVITATION_MISSING_JOURNAL',
            });
          }
          const journal = await em.getRepository(Journal).findOne({
            where: { id: inv.journalId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!journal || !journal.isActive) {
            throw new BadRequestException({
              message: 'The invited journal is not active',
              code: 'VALIDATION_ERROR',
            });
          }
          const role = await em
            .getRepository(Role)
            .findOneByOrFail({ slug: inv.roleSlug });
          await lockRoleHistoryUsers(em, [inviteeUserId]);
          await setRoleHistoryContext(em, 'invitation', inviteeUserId);
          await grants.upsert({ userId: inviteeUserId, roleId: role.id }, [
            'userId',
            'roleId',
          ]);
          const memberships = em.getRepository(JournalMembership);
          if (
            inv.roleSlug === ROLE_SLUGS.SECTION_EDITOR ||
            inv.roleSlug === ROLE_SLUGS.REVIEWER ||
            inv.roleSlug === ROLE_SLUGS.COPYEDITOR
          ) {
            if (
              !(await memberships.existsBy({
                userId: inviteeUserId,
                journalId: journal.id,
                roleSlug: inv.roleSlug,
              }))
            ) {
              await memberships.save(
                memberships.create({
                  userId: inviteeUserId,
                  journalId: journal.id,
                  roleSlug: inv.roleSlug,
                }),
              );
            }
          } else if (inv.roleSlug === ROLE_SLUGS.EDITOR) {
            const existingEditor = await memberships.findOneBy({
              journalId: journal.id,
              roleSlug: ROLE_SLUGS.EDITOR,
            });
            if (existingEditor && existingEditor.userId !== inviteeUserId) {
              throw new ConflictException({
                message: 'This journal already has an editor-in-chief',
                code: 'JOURNAL_ROLE_TAKEN',
              });
            }
            if (!existingEditor) {
              await memberships.save(
                memberships.create({
                  userId: inviteeUserId,
                  journalId: journal.id,
                  roleSlug: ROLE_SLUGS.EDITOR,
                }),
              );
            }
            const others = await invitations.findBy({
              id: Not(inv.id),
              journalId: journal.id,
              roleSlug: ROLE_SLUGS.EDITOR,
              status: RoleInvitationStatus.INVITED,
              createdAt: MoreThanOrEqual(invitationCutoff()),
            });
            if (others.length) {
              await invitations.update(
                { id: In(others.map(({ id }) => id)) },
                {
                  status: RoleInvitationStatus.CANCELLED,
                  resolvedAt: new Date(),
                  cancellationReason: 'position_filled',
                },
              );
              created = await this.notifications.createManyIfAbsent(
                others.map((other) => ({
                  userId: other.inviteeUserId,
                  type: NOTIFICATION_TYPE.EDITOR_INVITATION_CANCELLED,
                  params: {
                    journalTitleEn: journal.titleEn,
                    journalTitleAr: journal.titleAr,
                  },
                  href: '/dashboard',
                  idempotencyKey: `editor_invitation_cancelled:${other.id}`,
                })),
                em,
              );
            }
          } else if (inv.roleSlug === ROLE_SLUGS.JOURNAL_MANAGER) {
            const existingManager = await memberships.findOneBy({
              journalId: journal.id,
              roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
            });
            // Do not displace an active journal manager upon consent; vacant seats appoint immediately,
            // while occupied seats await an explicit audited handover via setJournalManagerJournals.
            if (!existingManager) {
              await memberships.save(
                memberships.create({
                  userId: inviteeUserId,
                  journalId: journal.id,
                  roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
                }),
              );
              await em.query(
                'INSERT INTO journal_manager_handovers (journal_id, actor_id, previous_manager_id, new_manager_id) VALUES ($1,$2,$3,$4)',
                [journal.id, inv.invitedByUserId, null, inviteeUserId],
              );
            }
          }
        }
        if (status === RoleInvitationStatus.CANCELLED) {
          inv.cancellationReason = 'withdrawn';
          const notice = await this.notifications.createIfAbsent(
            {
              userId: inviteeUserId,
              type: NOTIFICATION_TYPE.ROLE_INVITATION_WITHDRAWN,
              params: { role: inv.roleSlug },
              href: '/dashboard',
              idempotencyKey: `role_invitation_withdrawn:${inv.id}`,
            },
            em,
          );
          if (notice) created.push(notice);
        }
        inv.status = status;
        inv.resolvedAt = new Date();
        await invitations.save(inv);
        return created;
      },
    );
    if (notifications.length) this.notifications.emitCreated(notifications);
  }

  /**
   * Section-editor scope, as journal slugs.
   *
   * Stored in `journal_memberships` and exposed as the same slugs the portal
   * URLs use.
   */
  async getSectionEditorJournals(userId: string): Promise<string[]> {
    return this.journalMemberships.journalSlugsForUser(
      userId,
      ROLE_SLUGS.SECTION_EDITOR,
    );
  }

  async setSectionEditorJournals(
    userId: string,
    journals: string[],
    actorUserId: string,
  ): Promise<string[]> {
    return this.setJournalScope(
      userId,
      ROLE_SLUGS.SECTION_EDITOR,
      journals,
      actorUserId,
    );
  }

  /**
   * Editor-in-chief scope, as journal slugs. Same storage and wire shape as
   * the section-editor scope, on separate endpoints because the roles are
   * granted separately.
   *
   * An editor with no rows here has an empty queue and can edit no journal
   * (docs/authorization.md), so this is how the journal manager puts each
   * year's editor-in-chief in charge of their journal.
   */
  async getEditorJournals(userId: string): Promise<string[]> {
    return this.journalMemberships.journalSlugsForUser(
      userId,
      ROLE_SLUGS.EDITOR,
    );
  }

  async setEditorJournals(
    userId: string,
    journals: string[],
    actorUserId: string,
  ): Promise<string[]> {
    return this.setJournalScope(
      userId,
      ROLE_SLUGS.EDITOR,
      journals,
      actorUserId,
    );
  }

  async getJournalManagerJournals(userId: string): Promise<string[]> {
    return this.journalMemberships.journalSlugsForUser(
      userId,
      ROLE_SLUGS.JOURNAL_MANAGER,
    );
  }

  /**
   * Journals this user manages. A manager handing one of their own journals
   * to this user releases that seat in the same save.
   */
  async setJournalManagerJournals(
    userId: string,
    journals: string[],
    actorUserId: string,
  ): Promise<string[]> {
    assertOtherAdministrativeTarget(userId, actorUserId);
    const pending: Notification[] = [];
    const result = await this.usersRepo.manager.transaction(
      'SERIALIZABLE',
      async (em) => {
        const grants = em.getRepository(UserRole);
        const system = await grants.existsBy({
          userId: actorUserId,
          role: { slug: ROLE_SLUGS.SYSTEM_MANAGER },
        });
        if (!system) {
          throw new ForbiddenException({
            message: 'System manager required',
            code: 'SYSTEM_MANAGER_REQUIRED',
          });
        }
        const role = await em
          .getRepository(Role)
          .findOneByOrFail({ slug: ROLE_SLUGS.JOURNAL_MANAGER });
        if (!(await grants.existsBy({ userId, roleId: role.id }))) {
          throw new ConflictException(
            'The successor must first accept the journal manager invitation',
          );
        }
        const memberships = em.getRepository(JournalMembership);
        const roleSlug = ROLE_SLUGS.JOURNAL_MANAGER;
        const requested = [...new Set(journals)].sort();
        const selected = requested.length
          ? await em.getRepository(Journal).find({
              where: { slug: In(requested) },
              order: { id: 'ASC' },
              lock: { mode: 'pessimistic_write' },
            })
          : [];
        if (selected.length !== requested.length)
          throw new BadRequestException('Unknown journal');
        const currentHolders = selected.length
          ? await memberships.findBy({
              roleSlug,
              journalId: In(selected.map(({ id }) => id)),
            })
          : [];
        await lockRoleHistoryUsers(em, [
          userId,
          ...currentHolders.map((seat) => seat.userId),
        ]);
        await setRoleHistoryContext(em, 'admin', actorUserId);
        const existing = await memberships.findBy({ userId, roleSlug });
        if (
          existing.some(
            (seat) =>
              !selected.some((journal) => journal.id === seat.journalId),
          )
        ) {
          throw new ConflictException(
            'Appoint a successor on their card to hand over a journal',
          );
        }
        for (const journal of selected) {
          const current = await memberships.findOneBy({
            journalId: journal.id,
            roleSlug,
          });
          if (current?.userId === userId) continue;
          const consent = await em.getRepository(RoleInvitation).existsBy({
            inviteeUserId: userId,
            roleSlug,
            journalId: journal.id,
            status: RoleInvitationStatus.ACCEPTED,
          });
          if (!consent) {
            throw new ConflictException({
              message:
                'The successor must first accept an invitation for this journal',
              code: 'JOURNAL_APPOINTMENT_CONSENT_REQUIRED',
            });
          }
          if (current)
            assertOtherAdministrativeTarget(current.userId, actorUserId);
          const previous = current?.userId ?? null;
          await memberships.save(
            memberships.create({
              ...current,
              roleSlug,
              userId,
              journalId: journal.id,
            }),
          );
          if (previous) {
            pending.push(
              ...(await this.staffRelease.releaseUserFromJournalsInTransaction(
                em,
                previous,
                [journal.id],
                actorUserId,
                roleSlug,
              )),
            );
            if (!(await memberships.existsBy({ userId: previous, roleSlug }))) {
              await grants.delete({ userId: previous, roleId: role.id });
            }
          }
          await em.query(
            'INSERT INTO journal_manager_handovers (journal_id, actor_id, previous_manager_id, new_manager_id) VALUES ($1,$2,$3,$4)',
            [journal.id, actorUserId, previous, userId],
          );
          const notice = await this.notifications.createIfAbsent(
            {
              userId,
              type: NOTIFICATION_TYPE.JOURNAL_MANAGER_APPOINTED,
              params: {
                journalTitleEn: journal.titleEn,
                journalTitleAr: journal.titleAr,
              },
              href: '/dashboard',
              idempotencyKey: `journal_manager_appointed:${generateEntityId()}`,
            },
            em,
          );
          if (notice) pending.push(notice);
        }
        return requested;
      },
    );
    if (pending.length) this.notifications.emitCreated(pending);
    return result;
  }

  async getReviewerJournals(userId: string): Promise<string[]> {
    return this.journalMemberships.journalSlugsForUser(
      userId,
      ROLE_SLUGS.REVIEWER,
    );
  }

  async setReviewerJournals(
    userId: string,
    journals: string[],
    actorUserId: string,
  ): Promise<string[]> {
    return this.setJournalScope(
      userId,
      ROLE_SLUGS.REVIEWER,
      journals,
      actorUserId,
    );
  }

  /** Who holds the single editor-in-chief or journal-manager seat on each journal. */
  async visibleJournalScope(id: string, role: string, actor: RequestUser) {
    const all = await this.journalMemberships.journalSlugsForUser(id, role);
    if (
      actor.sub === id ||
      actor.permissionSlugs.includes(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
    )
      return all;
    const mine = await this.journalMemberships.journalSlugsForUser(
      actor.sub,
      ROLE_SLUGS.JOURNAL_MANAGER,
    );
    return all.filter((slug) => mine.includes(slug));
  }

  async listJournalRoleHolders(roleSlug: string, actor: RequestUser) {
    const holders =
      await this.journalMemberships.listSingletonRoleHolders(roleSlug);
    if (actor.permissionSlugs.includes(PERMISSION_SLUGS.USERS_MANAGE_ROLES))
      return holders;
    const mine = await this.journalMemberships.journalSlugsForUser(
      actor.sub,
      ROLE_SLUGS.JOURNAL_MANAGER,
    );
    return holders.filter((holder) => mine.includes(holder.journalSlug));
  }

  private async setJournalScope(
    userId: string,
    roleSlug: string,
    journals: string[],
    actorUserId: string,
  ): Promise<string[]> {
    assertOtherAdministrativeTarget(userId, actorUserId);
    const user = await this.findById(userId);
    if (!user) {
      throw new NotFoundException({
        message: 'User not found',
        code: 'NOT_FOUND',
      });
    }
    const targetGrants = await this.rbacService.getEffectiveForUser(userId);
    if (!targetGrants.roleSlugs.includes(roleSlug)) {
      throw new ConflictException(
        'The user must hold the role before receiving a journal appointment',
      );
    }
    const isPlatform = await this.rbacService.userHasPermission(
      actorUserId,
      PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    );
    const onlyRemove =
      roleSlug === ROLE_SLUGS.EDITOR || roleSlug === ROLE_SLUGS.SECTION_EDITOR;
    const pending: Notification[] = [];
    const onRemove = onlyRemove
      ? async (em: EntityManager, journalIds: string[]) => {
          pending.push(
            ...(await this.staffRelease.releaseUserFromJournalsInTransaction(
              em,
              userId,
              journalIds,
              actorUserId,
              roleSlug,
            )),
          );
        }
      : undefined;
    const stored = isPlatform
      ? await this.journalMemberships.setJournalSlugsForUser(
          userId,
          roleSlug,
          journals,
          onlyRemove,
          onRemove,
          actorUserId,
        )
      : await this.journalMemberships.setJournalSlugsWithinActor(
          actorUserId,
          userId,
          roleSlug,
          journals,
          onlyRemove,
          onRemove,
        );
    if (pending.length) this.notifications.emitCreated(pending);
    if (isPlatform) return stored;
    const managed = await this.journalMemberships.journalSlugsForUser(
      actorUserId,
      ROLE_SLUGS.JOURNAL_MANAGER,
    );
    return stored.filter((slug) => managed.includes(slug));
  }
}
