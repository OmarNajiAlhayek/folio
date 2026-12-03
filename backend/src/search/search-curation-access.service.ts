import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { RequestUser } from '../common/types/request-user';
import { Journal } from '../entities/journal.entity';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { ROLE_SLUGS } from '../rbac/permission-slugs';

@Injectable()
export class SearchCurationAccessService {
  constructor(
    private readonly memberships: JournalMembershipService,
    @InjectRepository(Journal)
    private readonly journals: Repository<Journal>,
  ) {}

  assertSystemManager(user: RequestUser): void {
    if (!user.roleSlugs.includes(ROLE_SLUGS.SYSTEM_MANAGER)) {
      throw new ForbiddenException({ message: 'Forbidden', code: 'FORBIDDEN' });
    }
  }

  async listScopes(user: RequestUser) {
    const canManagePlatform = user.roleSlugs.includes(
      ROLE_SLUGS.SYSTEM_MANAGER,
    );
    const select = { id: true, slug: true, titleAr: true, titleEn: true };
    const order = { slug: 'ASC' } as const;
    if (canManagePlatform) {
      return {
        canManagePlatform,
        journals: await this.journals.find({ select, order }),
      };
    }

    const roles = [ROLE_SLUGS.EDITOR, ROLE_SLUGS.JOURNAL_MANAGER].filter(
      (role) => user.roleSlugs.includes(role),
    );
    const ids = await Promise.all(
      roles.map((role) =>
        this.memberships.listJournalIdsForUser(user.sub, role),
      ),
    );
    return {
      canManagePlatform,
      journals: await this.journals.find({
        select,
        order,
        where: { id: In(ids.flat()) },
      }),
    };
  }

  async resolveScope(
    user: RequestUser,
    slug?: string,
  ): Promise<Journal | undefined> {
    if (slug === undefined) {
      this.assertSystemManager(user);
      return undefined;
    }
    const { journals } = await this.listScopes(user);
    const journal = journals.find((entry) => entry.slug === slug);
    if (!journal) {
      throw new ForbiddenException({ message: 'Forbidden', code: 'FORBIDDEN' });
    }
    return journal;
  }
}
