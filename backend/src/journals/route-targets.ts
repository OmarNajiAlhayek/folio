import type { Repository } from 'typeorm';
import { In } from 'typeorm';
import { User } from '../entities/user.entity';
import type { Submission } from '../entities/submission.entity';
import { submissionConflictOfInterest } from '../submissions/reviewer-availability';
import type { SectionEditorLink } from '../entities/section-editor.entity';
import { ROLE_SLUGS } from '../rbac/permission-slugs';
import type { JournalMembershipService } from './journal-membership.service';

export type RouteTarget = { userId: string; canRecordDecision: boolean };

/** Apply the same author/contributor policy to assignments and workflow mail. */
export async function nonConflictedStaffIds(
  users: Repository<User>,
  submission: Pick<Submission, 'authorId' | 'contributors'>,
  ids: string[],
): Promise<string[]> {
  const candidates = ids.filter((id) => id !== submission.authorId);
  if (
    !candidates.length ||
    !submission.contributors?.some((c) => c.email?.trim())
  ) {
    return candidates;
  }
  const rows = await users.find({
    where: { id: In(candidates) },
    select: ['id', 'email'],
  });
  const eligible = new Set(
    rows
      .filter((user) => !submissionConflictOfInterest(submission, user))
      .map((user) => user.id),
  );
  return candidates.filter((id) => eligible.has(id));
}

/**
 * Who a paper is handed to, in OJS order: every section editor linked to the
 * section; otherwise the single editor-in-chief; otherwise the single journal
 * manager; otherwise nobody.
 *
 * Only people who still hold a seat on the paper's journal count. A link, or a
 * seat, left behind after a role was taken away must not keep receiving that
 * journal's mail.
 */
export async function resolveRouteTargets(
  deps: {
    linksRepo: Repository<SectionEditorLink>;
    memberships: Pick<
      JournalMembershipService,
      'listUserIdsForJournal' | 'filterUserIdsInJournal'
    >;
    eligibleIds?: (ids: string[]) => Promise<string[]>;
  },
  submission: { sectionId: string | null; journalId: string },
): Promise<RouteTarget[]> {
  const eligibleIds =
    deps.eligibleIds ?? ((ids: string[]) => Promise.resolve(ids));
  if (submission.sectionId) {
    const links = await deps.linksRepo.find({
      where: { sectionId: submission.sectionId },
    });
    if (links.length > 0) {
      const seated = new Set(
        await deps.memberships.filterUserIdsInJournal(
          links.map((link) => link.userId),
          submission.journalId,
          ROLE_SLUGS.SECTION_EDITOR,
        ),
      );
      const eligible = new Set(await eligibleIds([...seated]));
      const valid = links.filter((link) => eligible.has(link.userId));
      // Links exist but nobody on them is still seated: fall through to the
      // chief and manager rather than leave the paper unassigned.
      if (valid.length > 0) {
        return valid.map((link) => ({
          userId: link.userId,
          canRecordDecision: link.canRecordDecision,
        }));
      }
    }
  }
  if (!submission.sectionId) return [];
  const chiefs = await eligibleIds(
    await deps.memberships.listUserIdsForJournal(
      submission.journalId,
      ROLE_SLUGS.EDITOR,
    ),
  );
  if (chiefs.length === 1) {
    return [{ userId: chiefs[0], canRecordDecision: true }];
  }
  if (chiefs.length > 1) return [];
  const managers = await eligibleIds(
    await deps.memberships.listUserIdsForJournal(
      submission.journalId,
      ROLE_SLUGS.JOURNAL_MANAGER,
    ),
  );
  if (managers.length === 1) {
    return [{ userId: managers[0], canRecordDecision: true }];
  }
  return [];
}
