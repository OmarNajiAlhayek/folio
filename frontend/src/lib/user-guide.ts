export const guideSections = {
  authors: [
    'account',
    'start-submission',
    'submit-manuscript',
    'track-manuscript',
    'revise-manuscript',
    'author-copyediting',
  ],
  roles: [
    'reviewers',
    'editors',
    'copyeditors',
    'journal-managers',
    'system-managers',
    'readers',
  ],
  reference: ['statuses', 'permissions', 'anonymity', 'troubleshooting'],
} as const;

export type GuideArticle =
  (typeof guideSections)[keyof typeof guideSections][number];

export const guideArticles = Object.values(guideSections).flat();

export function isGuideArticle(slug: string): slug is GuideArticle {
  return guideArticles.some((article) => article === slug);
}

export const guideScreenshots: Partial<
  Record<
    GuideArticle,
    readonly {
      name: string;
      width: number;
      height: number;
      heightAr?: number;
    }[]
  >
> = {
  account: [
    { name: 'registration', width: 430, height: 899 },
    { name: 'complete-profile', width: 446, height: 664, heightAr: 665 },
  ],
  'start-submission': [{ name: 'journal-section', width: 848, height: 418 }],
  'submit-manuscript': [{ name: 'manuscript-upload', width: 555, height: 774 }],
  'track-manuscript': [{ name: 'dashboard', width: 1104, height: 449 }],
  'revise-manuscript': [
    { name: 'revision', width: 555, height: 689, heightAr: 711 },
    { name: 'revision-mobile', width: 358, height: 800, heightAr: 809 },
  ],
};
