import { expect, test } from '@playwright/test';

const reviewer = {
  id: '98eceebc-3696-4f77-bfa9-405c4b5a5808',
  displayName: 'Samira Reviewer',
  email: 'samira@example.test',
  affiliation: null,
  currentMember: false,
  willingToReview: false,
  available: false,
  stats: {
    active: 1,
    overdue: 1,
    completed: 0,
    invitations: 26,
    declined: 25,
    avgDaysToComplete: null,
    onTimeRate: null,
  },
};

const cases = [
  {
    role: 'editor',
    locale: 'en',
    reviewers: 'Reviewers',
    journal: 'Journal',
    secondJournal: 'Journal B',
    search: 'Search by name or email',
    empty: 'No reviewers match your search.',
    next: 'Next',
    overdue: 'Overdue',
    retry: 'Try again',
  },
  {
    role: 'journal_manager',
    locale: 'ar',
    reviewers: 'المحكّمون',
    journal: 'المجلة',
    secondJournal: 'المجلة الثانية',
    search: 'ابحث بالاسم أو البريد الإلكتروني',
    empty: 'لا يوجد محكّمون يطابقون بحثك.',
    next: 'التالي',
    overdue: 'المتأخرة',
    retry: 'إعادة المحاولة',
  },
];

for (const fixture of cases) {
  test(`${fixture.role} browses journal reviewer history in ${fixture.locale}`, async ({
    page,
  }) => {
    let failed = false;
    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const pageNumber = Number(url.searchParams.get('page') ?? 1);
      if (url.pathname.endsWith('/auth/me')) {
        return route.fulfill({
          json: {
            id: 'staff',
            displayName: 'Journal staff',
            email: 'staff@example.test',
            roles: [fixture.role],
            permissions: ['submission.view_editor_queue'],
            profileComplete: true,
            emailVerified: true,
            orcid: '0000-0001-2345-6789',
            preferredLocale: fixture.locale,
            featuredPublicationIds: [],
          },
        });
      }
      if (url.pathname.endsWith('/reviewer-history/options')) {
        return route.fulfill({
          json: [
            { slug: 'a', titleEn: 'Journal A', titleAr: 'المجلة الأولى' },
            { slug: 'b', titleEn: 'Journal B', titleAr: 'المجلة الثانية' },
          ],
        });
      }
      if (url.pathname.endsWith(`/b/reviewers/${reviewer.id}`)) {
        return route.fulfill({
          json: {
            reviewer,
            history: {
              page: pageNumber,
              pageSize: 25,
              total: 26,
              items: [
                {
                  assignmentId: `${pageNumber}`,
                  submissionSlug: `paper-${pageNumber}`,
                  submissionTitle: `Journal B manuscript ${pageNumber}`,
                  assignedAt: '2026-01-01T10:00:00Z',
                  reviewDueAt: '2026-01-02T10:00:00Z',
                  round: pageNumber - 1,
                  status: pageNumber === 1 ? 'accepted' : 'declined',
                  overdue: pageNumber === 1,
                },
              ],
            },
          },
        });
      }
      if (url.pathname.endsWith('/reviewers')) {
        const q = url.searchParams.get('q');
        if (q === 'retry' && !failed) {
          failed = true;
          return route.fulfill({
            status: 500,
            json: { message: 'Test failure' },
          });
        }
        const items =
          url.pathname.endsWith('/b/reviewers') && q !== 'missing'
            ? [reviewer]
            : [];
        return route.fulfill({
          json: { items, total: items.length, page: 1, pageSize: 25 },
        });
      }
      if (url.pathname.endsWith('/notifications/stream'))
        return route.fulfill({ status: 204 });
      return route.fulfill({ json: [] });
    });

    await page.goto(`/${fixture.locale}/dashboard`);
    await page
      .locator('main')
      .getByRole('link', { name: new RegExp(fixture.reviewers) })
      .click();
    await expect(
      page.getByRole('heading', { name: fixture.reviewers }),
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute(
      'dir',
      fixture.locale === 'ar' ? 'rtl' : 'ltr',
    );
    await page.getByRole('combobox', { name: fixture.journal }).click();
    await page.getByRole('option', { name: fixture.secondJournal }).click();
    const search = page.getByRole('searchbox', { name: fixture.search });
    await search.fill('missing');
    await expect(page.getByText(fixture.empty)).toBeVisible();
    await search.fill('retry');
    await expect(page.getByRole('alert')).toBeVisible();
    await page
      .getByRole('button', { name: fixture.retry, exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: reviewer.displayName }),
    ).toBeVisible();
    await search.fill('Samira');

    const openHistory = page.getByRole('button', {
      name: reviewer.displayName,
    });
    await openHistory.click();
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByRole('link', { name: 'Journal B manuscript 1' }),
    ).toHaveAttribute('href', `/${fixture.locale}/submissions/paper-1`);
    await expect(
      dialog.getByText(fixture.overdue, { exact: true }).first(),
    ).toBeVisible();
    await dialog
      .getByRole('button', { name: fixture.next, exact: true })
      .click();
    await expect(
      dialog.getByRole('link', { name: 'Journal B manuscript 2' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(openHistory).toBeFocused();
  });
}
