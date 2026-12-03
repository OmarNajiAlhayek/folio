import { EntityManager, In } from 'typeorm';
import { ReviewDiscussion } from '../entities/review-discussion.entity';
import { Submission } from '../entities/submission.entity';

// Hold the same submission locks used when opening a discussion until the reset commits.
export async function assertNoDiscussionsBeforeReset(
  manager: EntityManager,
  submissionIds?: string[],
): Promise<void> {
  const discussions = manager.getRepository(ReviewDiscussion);
  if (submissionIds) {
    await manager
      .getRepository(Submission)
      .createQueryBuilder('submission')
      .select('submission.id')
      .where({ id: In(submissionIds) })
      .orderBy('submission.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
  } else {
    await manager.query('LOCK TABLE submissions IN ACCESS EXCLUSIVE MODE');
  }
  const hasDiscussions = submissionIds
    ? await discussions.existsBy({ submissionId: In(submissionIds) })
    : await discussions.exists();
  if (hasDiscussions) {
    throw new Error('Reset would delete sent discussions');
  }
}
