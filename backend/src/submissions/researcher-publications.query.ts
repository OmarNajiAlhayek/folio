import type { Repository } from 'typeorm';
import { Submission } from '../entities/submission.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';

export const RESEARCHER_PUBLICATIONS_PAGE_SIZE = 50;

export function researcherPublicationsQuery(
  repository: Repository<Submission>,
  researcherId: string,
) {
  return repository
    .createQueryBuilder('s')
    .where('s.status = :status', { status: SubmissionStatus.PUBLISHED })
    .andWhere(
      `(
        s.author_id = :researcherId
        OR EXISTS (
          SELECT 1 FROM users researcher
          CROSS JOIN LATERAL jsonb_array_elements(s.contributors) contributor
          WHERE researcher.id = :researcherId
            AND researcher.email_verified_at IS NOT NULL
            AND lower(btrim(contributor->>'email')) = lower(researcher.email)
        )
      )`,
      { researcherId },
    );
}
