import { IsNull, Raw, type DataSource } from 'typeorm';
import { Submission } from '../entities/submission.entity';
import { User } from '../entities/user.entity';
import { researcherPublicationsQuery } from '../submissions/researcher-publications.query';

const ENGINEERING_PROFILES = [
  {
    email: 'author1.engj@folio.dev',
    bio: 'Demo researcher working on wireless sensing, energy monitoring, and reproducible engineering studies.',
    reviewKeywords:
      'Wireless sensing, Energy monitoring, Reproducible research',
    reviewAreas: null,
  },
  {
    email: 'author2.engj@folio.dev',
    bio: 'Demo engineering researcher and co-author in the journal catalog.',
    reviewKeywords: 'Engineering methods, Open research data',
    reviewAreas: null,
  },
  {
    email: 'reviewer1.engj@folio.dev',
    bio: 'Demo reviewer for the Engineering Sciences journal.',
    reviewKeywords: 'Research methods, Applied engineering',
    reviewAreas: 'Engineering methods, Reproducibility, Research design',
  },
];

export async function seedResearcherProfileFixtures(dataSource: DataSource) {
  const publicProfiles: string[] = [];

  await dataSource.transaction(async (manager) => {
    const profiles = manager.getRepository(User);
    const submissions = manager.getRepository(Submission);
    for (const demo of ENGINEERING_PROFILES) {
      const user = await profiles.findOneBy({ email: demo.email });
      if (!user) continue;

      const featured = demo.reviewAreas
        ? []
        : await researcherPublicationsQuery(submissions, user.id)
            .select('s.id')
            .orderBy('s.publishedAt', 'DESC', 'NULLS LAST')
            .addOrderBy('s.id', 'DESC')
            .take(3)
            .getMany();
      // Fill only untouched demo profiles so a re-seed preserves later edits.
      const result = await profiles.update(
        {
          id: user.id,
          profilePublic: false,
          bio: IsNull(),
          reviewerProfilePublic: false,
          publicReviewAreas: IsNull(),
          featuredPublicationIds: Raw((column) => `cardinality(${column}) = 0`),
        },
        {
          profilePublic: true,
          bio: demo.bio,
          reviewKeywords: user.reviewKeywords ?? demo.reviewKeywords,
          reviewerProfilePublic: demo.reviewAreas !== null,
          publicReviewAreas: demo.reviewAreas,
          featuredPublicationIds: featured.map(({ id }) => id),
        },
      );
      if (user.profilePublic || result.affected) {
        publicProfiles.push(
          `/en/profiles/${encodeURIComponent(user.profileSlug)}`,
        );
      }
    }
  });

  if (!publicProfiles.length) {
    console.log(
      'No public Engineering demo profiles found. The catalog accounts are created by the full development seed.',
    );
    return;
  }
  for (const path of publicProfiles) {
    console.log(`Demo researcher profile: ${path}`);
  }
}
