import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { Notification } from '../entities/notification.entity';
import { Journal } from '../entities/journal.entity';
import { JournalSection } from '../entities/journal-section.entity';
import { SectionEditorAssignment } from '../entities/section-editor-assignment.entity';
import { SectionEditorLink } from '../entities/section-editor.entity';
import { Submission } from '../entities/submission.entity';
import { User } from '../entities/user.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { ROLE_SLUGS } from '../rbac/permission-slugs';
import { NOTIFICATION_TYPE } from '../notifications/notification-types';
import { NotificationsService } from '../notifications/notifications.service';
import { generateEntityId } from '@folio/shared';
import { JournalMembershipService } from './journal-membership.service';
import { nonConflictedStaffIds, resolveRouteTargets } from './route-targets';

/** Papers still moving through the workflow. Published and closed ones keep their history. */
const OPEN_STATUSES = [
  SubmissionStatus.SUBMITTED,
  SubmissionStatus.UNDER_REVIEW,
  SubmissionStatus.REVISIONS_REQUESTED,
  SubmissionStatus.ACCEPTED,
  SubmissionStatus.COPYEDITING,
];

/**
 * Takes a person off a journal's papers when they lose their seat there.
 *
 * A paper's assignees and a section's editor links are written once, at submit
 * and when a manager links someone. Taking a role or a journal away from a
 * person did not touch them, so that person kept receiving notifications and
 * email for a journal they no longer serve, and new papers kept being routed
 * to them. This removes both and hands any paper left without an assignee to
 * whoever now holds the seat.
 */
@Injectable()
export class StaffReleaseService {
  /** Use the appointment transaction for both routing reads and handover writes. */
  private forTransaction(em: EntityManager): StaffReleaseService {
    const journals = em.getRepository(Journal);
    return new StaffReleaseService(
      journals,
      em.getRepository(JournalSection),
      em.getRepository(SectionEditorLink),
      em.getRepository(SectionEditorAssignment),
      em.getRepository(Submission),
      this.memberships.forTransaction(em),
      this.notifications,
    );
  }

  constructor(
    @InjectRepository(Journal)
    private readonly journalsRepo: Repository<Journal>,
    @InjectRepository(JournalSection)
    private readonly sectionsRepo: Repository<JournalSection>,
    @InjectRepository(SectionEditorLink)
    private readonly linksRepo: Repository<SectionEditorLink>,
    @InjectRepository(SectionEditorAssignment)
    private readonly assignmentsRepo: Repository<SectionEditorAssignment>,
    @InjectRepository(Submission)
    private readonly submissionsRepo: Repository<Submission>,
    private readonly memberships: JournalMembershipService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * For a role taken away everywhere: checks every journal, including ones the
   * person only reached through a leftover section link.
   */
  async releaseUserFromAllJournals(
    userId: string,
    reassignedById: string = userId,
  ): Promise<void> {
    const journals = await this.journalsRepo.find({ select: ['id'] });
    await this.releaseUserFromJournals(
      userId,
      journals.map((j) => j.id),
      reassignedById,
    );
  }

  /**
   * Call after the person's memberships have been changed. For each journal
   * where they no longer hold the seat:
   *  - their section links there are removed (unless they are still a section
   *    editor of that journal);
   *  - they are taken off its open papers (unless they still hold any editor,
   *    manager or section-editor seat there), and papers left with nobody are
   *    routed again.
   */
  async releaseUserFromJournals(
    userId: string,
    journalIds: string[],
    reassignedById: string = userId,
  ): Promise<void> {
    const pending = await this.assignmentsRepo.manager.transaction((em) =>
      this.releaseUserFromJournalsInTransaction(
        em,
        userId,
        journalIds,
        reassignedById,
      ),
    );
    this.emitPendingNotifications(pending);
  }

  emitPendingNotifications(pending: Notification[]): void {
    if (pending.length) this.notifications.emitCreated(pending);
  }

  releaseUserFromJournalsInTransaction(
    em: EntityManager,
    userId: string,
    journalIds: string[],
    reassignedById: string,
    removedRole?: string,
  ): Promise<Notification[]> {
    return this.forTransaction(em).releaseAndReassign(
      userId,
      journalIds,
      reassignedById,
      removedRole,
    );
  }

  private async releaseAndReassign(
    userId: string,
    journalIds: string[],
    reassignedById: string,
    removedRole?: string,
  ): Promise<Notification[]> {
    const pending: Notification[] = [];
    for (const journalId of [...new Set(journalIds)].sort()) {
      if (removedRole) {
        const journal = await this.journalsRepo.findOneByOrFail({
          id: journalId,
        });
        const notice = await this.notifications.createIfAbsent(
          {
            userId,
            type: NOTIFICATION_TYPE.JOURNAL_APPOINTMENT_REMOVED,
            params: {
              role: removedRole,
              journalTitleEn: journal.titleEn,
              journalTitleAr: journal.titleAr,
            },
            href: '/dashboard',
            idempotencyKey: `journal_appointment_removed:${generateEntityId()}`,
          },
          this.assignmentsRepo.manager,
        );
        if (notice) pending.push(notice);
      }
      const stillSectionEditor =
        (
          await this.memberships.filterUserIdsInJournal(
            [userId],
            journalId,
            ROLE_SLUGS.SECTION_EDITOR,
          )
        ).length > 0;
      if (!stillSectionEditor) {
        const sections = await this.sectionsRepo.find({
          where: { journalId },
          select: ['id'],
        });
        if (sections.length > 0) {
          await this.linksRepo.delete({
            userId,
            sectionId: In(sections.map((s) => s.id)),
          });
        }
      }

      const stillStaff =
        (
          await this.memberships.filterStaffUserIdsInJournal(
            [userId],
            journalId,
          )
        ).length > 0;
      if (stillStaff) continue;

      const mine = await this.assignmentsRepo.find({
        where: {
          sectionEditorId: userId,
          submission: { journalId, status: In(OPEN_STATUSES) },
        },
        select: ['submissionId'],
      });
      if (mine.length === 0) continue;
      const papers = await this.submissionsRepo.find({
        where: {
          id: In(mine.map((row) => row.submissionId)),
          journalId,
          status: In(OPEN_STATUSES),
        },
        select: [
          'id',
          'journalId',
          'sectionId',
          'authorId',
          'contributors',
          'slug',
          'title',
        ],
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      if (papers.length === 0) continue;
      await this.assignmentsRepo.delete({
        sectionEditorId: userId,
        submissionId: In(papers.map((paper) => paper.id)),
      });

      for (const paper of papers) {
        const left = await this.assignmentsRepo.count({
          where: { submissionId: paper.id },
        });
        if (left > 0) continue;
        const targets = await resolveRouteTargets(
          {
            linksRepo: this.linksRepo,
            memberships: this.memberships,
            eligibleIds: (ids) =>
              nonConflictedStaffIds(
                this.assignmentsRepo.manager.getRepository(User),
                paper,
                ids,
              ),
          },
          paper,
        );
        if (targets.length === 0) continue;
        const assignments = await this.assignmentsRepo.save(
          targets.map((target) =>
            this.assignmentsRepo.create({
              submissionId: paper.id,
              sectionEditorId: target.userId,
              assignedById: reassignedById,
              canRecordDecision: target.canRecordDecision,
              recommendation: null,
            }),
          ),
        );
        if (paper.slug) {
          pending.push(
            ...(await this.notifications.createManyIfAbsent(
              assignments.map((assignment) => ({
                userId: assignment.sectionEditorId,
                type: NOTIFICATION_TYPE.SECTION_EDITOR_ASSIGNED,
                params: { submissionTitle: paper.title },
                href: `/submissions/${paper.slug}`,
                idempotencyKey: `section_editor_assigned:${assignment.id}`,
              })),
              this.assignmentsRepo.manager,
            )),
          );
        }
      }
    }
    return pending;
  }
}
