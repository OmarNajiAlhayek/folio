import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import type { RequestUser } from '../common/types/request-user';
import { Journal } from '../entities/journal.entity';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import type { UpdateJournalMetadataDto } from './dto/update-journal-metadata.dto';
import { normalizeIssn } from './issn.util';
import { JournalMembershipService } from './journal-membership.service';

export type EditableJournal = {
  slug: string;
  titleAr: string;
  titleEn: string;
  issn: string | null;
  eissn: string | null;
  descriptionAr: string | null;
  descriptionEn: string | null;
  canEditTitles: boolean;
  canEditIssns: boolean;
  canEditDescription: boolean;
  updatedAt: Date;
};

const TITLE_FIELDS = ['titleAr', 'titleEn'] as const;
const ISSN_FIELDS = ['issn', 'eissn'] as const;
const DESCRIPTION_FIELDS = ['descriptionAr', 'descriptionEn'] as const;

type JournalEditAccess = Pick<
  EditableJournal,
  'canEditTitles' | 'canEditIssns' | 'canEditDescription'
>;

@Injectable()
export class JournalMetadataService {
  constructor(
    @InjectRepository(Journal)
    private readonly journalsRepo: Repository<Journal>,
    private readonly memberships: JournalMembershipService,
  ) {}

  /**
   * Journals this caller may edit, in display order. Inactive journals are
   * included: a retired title's archive still publishes its ISSN.
   */
  async listEditable(user: RequestUser): Promise<EditableJournal[]> {
    const scope = await this.editScope(user);
    const ids = [...new Set([...scope.managerIds, ...scope.editorIds])];
    if (!scope.allIssns && ids.length === 0) return [];
    const journals = await this.journalsRepo.find({
      where: scope.allIssns ? {} : { id: In(ids) },
      order: { sortOrder: 'ASC' },
    });
    return journals.map((journal) =>
      this.toEditable(journal, scope.accessFor(journal.id)),
    );
  }

  /** Editorial board access requires a manager or editor membership. */
  async findEditableJournal(user: RequestUser, slug: string): Promise<Journal> {
    const journal = await this.getJournal(this.journalsRepo, slug);
    const scope = await this.editScope(user);
    if (!scope.accessFor(journal.id).canEditDescription) {
      throw new ForbiddenException({
        message: 'You can only edit journals you manage or edit',
        code: 'JOURNAL_OUT_OF_SCOPE',
      });
    }
    return journal;
  }

  /** The journal a reader can submit to. Inactive titles are not offered. */
  async findPublicJournal(slug: string): Promise<Journal> {
    const journal = await this.journalsRepo.findOne({
      where: { slug, isActive: true },
    });
    if (!journal) {
      throw new NotFoundException({
        message: 'Journal not found',
        code: 'NOT_FOUND',
      });
    }
    return journal;
  }

  /** Sections and registered titles: the manager of this journal only. */
  async findManagedJournal(user: RequestUser, slug: string): Promise<Journal> {
    const journal = await this.getJournal(this.journalsRepo, slug);
    const managerIds = await this.managerJournalIds(user);
    if (!managerIds.includes(journal.id)) {
      throw new ForbiddenException({
        message: 'You can only edit sections of a journal you manage',
        code: 'JOURNAL_OUT_OF_SCOPE',
      });
    }
    return journal;
  }

  async update(
    user: RequestUser,
    slug: string,
    dto: UpdateJournalMetadataDto,
  ): Promise<EditableJournal> {
    const scope = await this.editScope(user);
    const update = async (repo: Repository<Journal>) => {
      const journal = await this.getJournal(repo, slug);
      return this.applyPatch(repo, journal, dto, scope.accessFor(journal.id));
    };

    if (
      scope.hasIssnPermission &&
      ISSN_FIELDS.some((field) => dto[field] !== undefined)
    ) {
      return this.journalsRepo.manager.transaction(async (manager) => {
        // The uniqueness rule spans both columns and all journals.
        await manager.query('LOCK TABLE journals IN SHARE ROW EXCLUSIVE MODE');
        return update(manager.getRepository(Journal));
      });
    }

    return update(this.journalsRepo);
  }

  private async applyPatch(
    repo: Repository<Journal>,
    journal: Journal,
    dto: UpdateJournalMetadataDto,
    access: JournalEditAccess,
  ): Promise<EditableJournal> {
    if (
      !access.canEditTitles &&
      !access.canEditIssns &&
      !access.canEditDescription
    ) {
      throw new ForbiddenException({
        message: 'You cannot edit this journal',
        code: 'JOURNAL_OUT_OF_SCOPE',
      });
    }
    const patch: Partial<Journal> = {};

    for (const field of TITLE_FIELDS) {
      const next = dto[field]?.trim();
      if (next === undefined || next === journal[field]) continue;
      if (!access.canEditTitles) {
        throw new ForbiddenException({
          message: 'Only the journal manager can change journal titles',
          code: 'JOURNAL_TITLES_FORBIDDEN',
        });
      }
      if (next === '') {
        throw new BadRequestException({
          message: `${field} cannot be empty`,
          code: 'VALIDATION_ERROR',
        });
      }
      patch[field] = next;
    }

    for (const field of ISSN_FIELDS) {
      const raw = dto[field];
      if (raw === undefined) continue;
      // Older versions of the form send both current numbers with a description edit.
      if ((raw?.trim() || null) === journal[field]) continue;
      if (!access.canEditIssns) {
        throw new ForbiddenException({
          message:
            "Only the system manager, journal manager, or editor-in-chief can edit this journal's ISSNs",
          code: 'JOURNAL_ISSNS_FORBIDDEN',
          field,
        });
      }
      const next = this.parseIssn(raw, field);
      if (next !== journal[field]) patch[field] = next;
    }

    for (const field of DESCRIPTION_FIELDS) {
      const raw = dto[field];
      if (raw === undefined) continue;
      const next = raw?.trim() || null;
      if (next === journal[field]) continue;
      if (!access.canEditDescription) {
        throw new ForbiddenException({
          message:
            'Only a manager or editor of this journal can change its aims and scope',
          code: 'JOURNAL_DESCRIPTION_FORBIDDEN',
        });
      }
      patch[field] = next;
    }

    if (patch.issn !== undefined || patch.eissn !== undefined) {
      await this.assertIssnsUsable(
        repo,
        journal.id,
        patch.issn !== undefined ? patch.issn : journal.issn,
        patch.eissn !== undefined ? patch.eissn : journal.eissn,
      );
    }

    if (Object.keys(patch).length === 0)
      return this.toEditable(journal, access);
    await repo.update(journal.id, patch);
    return this.toEditable(await this.getJournal(repo, journal.slug), access);
  }

  private async getJournal(
    repo: Repository<Journal>,
    slug: string,
  ): Promise<Journal> {
    const journal = await repo.findOne({ where: { slug } });
    if (!journal) {
      throw new NotFoundException({
        message: 'Journal not found',
        code: 'NOT_FOUND',
      });
    }
    return journal;
  }

  private async editScope(user: RequestUser) {
    const canEditMetadata = user.permissionSlugs.includes(
      PERMISSION_SLUGS.JOURNAL_EDIT_METADATA,
    );
    const canEditTitles =
      canEditMetadata &&
      user.permissionSlugs.includes(PERMISSION_SLUGS.JOURNAL_EDIT_TITLES);
    const hasIssnPermission = user.permissionSlugs.includes(
      PERMISSION_SLUGS.JOURNAL_EDIT_ISSN,
    );
    const allIssns =
      hasIssnPermission && user.roleSlugs.includes(ROLE_SLUGS.SYSTEM_MANAGER);
    const [managerIds, editorIds]: [string[], string[]] = await Promise.all([
      canEditMetadata || hasIssnPermission ? this.managerJournalIds(user) : [],
      canEditMetadata || hasIssnPermission ? this.editorJournalIds(user) : [],
    ]);

    return {
      managerIds,
      editorIds,
      allIssns,
      hasIssnPermission,
      accessFor: (journalId: string): JournalEditAccess => {
        const managesJournal = managerIds.includes(journalId);
        const hasJournalAppointment =
          managesJournal || editorIds.includes(journalId);
        return {
          canEditTitles: canEditTitles && managesJournal,
          canEditIssns:
            allIssns || (hasIssnPermission && hasJournalAppointment),
          canEditDescription: canEditMetadata && hasJournalAppointment,
        };
      },
    };
  }

  private editorJournalIds(user: RequestUser): Promise<string[]> {
    if (!user.roleSlugs.includes(ROLE_SLUGS.EDITOR)) return Promise.resolve([]);
    return this.memberships.listJournalIdsForUser(user.sub, ROLE_SLUGS.EDITOR);
  }

  private managerJournalIds(user: RequestUser): Promise<string[]> {
    if (!user.roleSlugs.includes(ROLE_SLUGS.JOURNAL_MANAGER)) {
      return Promise.resolve([]);
    }
    return this.memberships.listJournalIdsForUser(
      user.sub,
      ROLE_SLUGS.JOURNAL_MANAGER,
    );
  }

  private parseIssn(raw: string | null, field: 'issn' | 'eissn') {
    if (raw === null || raw.trim() === '') return null;
    const issn = normalizeIssn(raw);
    if (!issn) {
      throw new BadRequestException({
        message: `${field} is not a valid ISSN (NNNN-NNNC with a correct check digit)`,
        code: 'INVALID_ISSN',
        field,
      });
    }
    return issn;
  }

  /**
   * An ISSN names exactly one edition of one title. The print and electronic
   * editions carry different numbers, and no two journals share one.
   */
  private async assertIssnsUsable(
    repo: Repository<Journal>,
    journalId: string,
    issn: string | null,
    eissn: string | null,
  ): Promise<void> {
    if (issn && eissn && issn === eissn) {
      throw new BadRequestException({
        message: 'The print ISSN and the e-ISSN must be different numbers',
        code: 'ISSN_DUPLICATE',
      });
    }
    const numbers = [issn, eissn].filter((n): n is string => Boolean(n));
    if (numbers.length === 0) return;
    const clash = await repo.findOne({
      where: [
        { id: Not(journalId), issn: In(numbers) },
        { id: Not(journalId), eissn: In(numbers) },
      ],
      select: ['id', 'slug'],
    });
    if (clash) {
      throw new BadRequestException({
        message: `That ISSN already belongs to the journal "${clash.slug}"`,
        code: 'ISSN_IN_USE',
      });
    }
  }

  private toEditable(j: Journal, access: JournalEditAccess): EditableJournal {
    return {
      slug: j.slug,
      titleAr: j.titleAr,
      titleEn: j.titleEn,
      issn: j.issn,
      eissn: j.eissn,
      descriptionAr: j.descriptionAr,
      descriptionEn: j.descriptionEn,
      ...access,
      updatedAt: j.updatedAt,
    };
  }
}
