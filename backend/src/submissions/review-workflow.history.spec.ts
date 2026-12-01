import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AssignmentStatus } from '../entities/review-assignment.entity';
import { ReviewRecommendation } from '../entities/review.entity';
import { ReviewWorkflowService } from './review-workflow.service';
import { submissionsServiceTestProviders } from './submissions-service.testing';

describe('Reviewer assignment history', () => {
  const submittedAt = new Date('2026-03-10T12:00:00Z');
  const assignment = {
    id: 'assignment-one',
    slug: 'paper--assignment-one',
    reviewerId: 'reviewer-one',
    status: AssignmentStatus.COMPLETED,
    round: 1,
    submission: {
      files: [
        {
          id: 'own-attachment',
          kind: 'review_response',
          reviewAssignmentId: 'assignment-one',
          originalName: 'notes.pdf',
          storageKey: 'internal-path',
        },
        {
          id: 'other-attachment',
          kind: 'review_response',
          reviewAssignmentId: 'assignment-two',
          originalName: 'other-review.pdf',
        },
      ],
    },
  };
  const review = {
    id: 'review-one',
    recommendation: ReviewRecommendation.REVISIONS,
    submittedAt,
    commentsForAuthor: 'Author feedback',
    commentsToEditorOnly: 'Confidential feedback',
  };
  const assignmentsRepo = {
    findOne: jest.fn().mockResolvedValue({ ...assignment, review }),
    find: jest.fn().mockResolvedValue([{ ...assignment, review }]),
  };
  let workflow: ReviewWorkflowService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: submissionsServiceTestProviders({ assignmentsRepo }),
    }).compile();
    workflow = moduleRef.get(ReviewWorkflowService);
  });

  it('returns the saved report and only that assignment’s attachments to its reviewer', async () => {
    const result = await workflow.getMyAssignmentBySlug(
      assignment.slug,
      assignment.reviewerId,
    );

    expect(result.review).toEqual({
      ...review,
      files: [{ id: 'own-attachment', originalName: 'notes.pdf' }],
    });
    expect(result.round).toBe(1);
  });

  it('denies access to another reviewer', async () => {
    await expect(
      workflow.getMyAssignmentBySlug(assignment.slug, 'reviewer-two'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps report content out of the assignments list', async () => {
    const [result] = await workflow.listMyAssignments(assignment.reviewerId);

    expect(result.status).toBe(AssignmentStatus.COMPLETED);
    expect(result).not.toHaveProperty('review');
  });
});
