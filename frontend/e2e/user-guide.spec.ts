import { expect, test } from '@playwright/test';
import ar from '../messages/ar.json';
import en from '../messages/en.json';

const author = {
  id: 'demo-author',
  displayName: 'Demo author',
  emailVerified: true,
  profileComplete: true,
  roles: ['author'],
  permissions: ['submission.manage_own'],
};

for (const locale of ['en', 'ar'] as const) {
  const { UserGuide: guide } = locale === 'ar' ? ar : en;

  test(`public ${locale} guide supports bilingual search and all statuses`, async ({
    page,
  }) => {
    if (locale === 'ar')
      await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${locale}/guide`);
    await expect(
      page.getByRole('heading', { name: guide.title, exact: true }),
    ).toBeVisible();
    const search = page.getByRole('searchbox', { name: guide.search });
    await search.fill(
      locale === 'ar'
        ? 'upload manuscript'
        : ar.UserGuide.articles.account.title,
    );
    await expect(
      page.locator(
        `a[href$="/guide/${locale === 'ar' ? 'submit-manuscript' : 'account'}"]`,
      ),
    ).toBeVisible();
    await search.fill('zzznomatch');
    await expect(
      page.getByText(guide.noResults, { exact: true }),
    ).toBeVisible();
    await search.clear();
    await expect(page.locator('main ul li')).toHaveCount(16);
    await page.locator('a[href$="/guide/statuses"]').click();
    await expect(
      page.getByRole('heading', { name: guide.articles.statuses.title }),
    ).toBeVisible();
    await expect(page.locator('article ul li')).toHaveCount(9);
    await expect(page.locator('html')).toHaveAttribute(
      'dir',
      locale === 'ar' ? 'rtl' : 'ltr',
    );
  });
}

test('author welcome can be dismissed and reopened while manuscript actions stay available', async ({
  page,
}) => {
  const { AuthorOnboarding: onboarding, UserGuide: guide } = en;
  const journal = { titleEn: 'Demo journal', titleAr: 'مجلة تجريبية' };
  let manuscripts: object[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/stream')) return route.abort();
    const json = path.endsWith('/auth/me')
      ? author
      : path.endsWith('/author/next-actions')
        ? manuscripts
        : [];
    return route.fulfill({ json });
  });
  await page.goto('/en/dashboard');
  await expect(
    page.getByRole('heading', { name: onboarding.welcome }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: onboarding.start, exact: true }),
  ).toHaveAttribute('href', '/en/submissions/new');
  await page.getByRole('button', { name: onboarding.dismiss }).click();
  await page.reload();
  await expect(
    page.getByRole('link', { name: onboarding.start, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: onboarding.welcome }),
  ).toHaveCount(0);

  manuscripts = [
    {
      id: 'draft',
      slug: 'draft',
      title: 'Draft paper',
      journal,
      status: 'draft',
    },
    {
      id: 'revision',
      slug: 'revision',
      title: 'Revision paper',
      journal,
      status: 'revisions_requested',
      revisionRound: 2,
    },
    {
      id: 'copyedit',
      slug: 'copyedit',
      title: 'Copyediting paper',
      journal,
      status: 'copyediting',
      awaitingCopyeditResponse: true,
    },
    {
      id: 'waiting',
      slug: 'waiting',
      title: 'Review paper',
      journal,
      status: 'under_review',
    },
  ];
  await page.goto('/en/guide/start-submission');
  await page.getByRole('link', { name: guide.reopen }).click();
  const panel = page.locator('#author-next-actions');
  await expect(
    panel.getByRole('heading', { name: onboarding.welcome }),
  ).toBeVisible();
  await expect(panel.locator('li').first()).toHaveAttribute(
    'data-author-action',
    'revision',
  );
  await expect(
    panel.getByRole('link', { name: /Respond to the revision request/ }),
  ).toHaveAttribute(
    'href',
    '/en/submissions/revision?reviewRound=2#review-rounds',
  );
  await expect(
    panel.getByRole('link', { name: /Respond to copyediting/ }),
  ).toHaveAttribute('href', '/en/submissions/copyedit#copyediting');
  await expect(panel.getByText(onboarding.actions.review)).toBeVisible();
  await panel.getByRole('button', { name: onboarding.dismiss }).click();
  await expect(
    panel.getByRole('heading', { name: onboarding.welcome }),
  ).toHaveCount(0);
  await expect(panel.locator('li')).toHaveCount(4);
});

test('the guide reopens dismissed onboarding after sign-in', async ({
  page,
}) => {
  await page.addInitScript((id) => {
    localStorage.setItem(`folio:author-onboarding:${id}`, 'dismissed');
  }, author.id);
  let signedIn = false;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/stream')) return route.abort();
    if (path.endsWith('/auth/login')) {
      signedIn = true;
      return route.fulfill({ json: {} });
    }
    if (path.endsWith('/auth/me') || path.endsWith('/auth/refresh')) {
      return route.fulfill(
        signedIn
          ? { json: author }
          : {
              status: 401,
              json: { message: 'Unauthorized' },
            },
      );
    }
    return route.fulfill({ json: [] });
  });

  await page.goto('/ar/guide/start-submission');
  await page.getByRole('link', { name: ar.UserGuide.reopen }).click();
  await expect(page).toHaveURL(/\/ar\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe(
    '/dashboard?authorOnboarding=1',
  );
  const password = page.locator('input[name=password]');
  await expect(async () => {
    await page.getByRole('button', { name: ar.Login.showPassword }).click({
      timeout: 500,
    });
    await expect(password).toHaveAttribute('type', 'text', { timeout: 500 });
  }).toPass({ timeout: 5000 });
  await page.locator('input[name=email]').fill('author@example.com');
  await password.fill('DemoPassword123!');
  await page
    .getByRole('button', { name: ar.Login.signIn, exact: true })
    .click();
  await expect(page).toHaveURL(/\/ar\/dashboard\?authorOnboarding=1$/);
  await expect(
    page.getByRole('heading', { name: ar.AuthorOnboarding.welcome }),
  ).toBeVisible();
});

test('the dashboard updates immediately after the author marks copyediting ready', async ({
  page,
}) => {
  const submission = {
    id: 'copyedit-paper',
    slug: 'copyedit-paper',
    authorId: author.id,
    title: 'Paper in copyediting',
    abstract: 'Example abstract for the author workflow.',
    status: 'copyediting',
    createdAt: '2026-01-01T10:00:00Z',
    updatedAt: '2026-01-02T10:00:00Z',
    files: [],
  };
  let ready = false;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/stream')) return route.abort();
    if (
      path.endsWith('/copyedit-assignments/copyedit-task/ready') &&
      route.request().method() === 'POST'
    ) {
      ready = true;
      return route.fulfill({ json: {} });
    }
    let json: unknown = [];
    if (path.endsWith('/auth/me')) {
      json = author;
    } else if (path.endsWith('/author/next-actions')) {
      json = [
        {
          ...submission,
          awaitingCopyeditResponse: !ready,
          readyForProduction: ready,
        },
      ];
    } else if (path.endsWith(`/submissions/${submission.slug}`)) {
      json = submission;
    } else if (path.endsWith('/copyedit-notes')) {
      json = [
        {
          id: 'copyedit-note',
          assignmentId: 'copyedit-assignment',
          assignmentSlug: 'copyedit-task',
          assignmentStatus: ready ? 'ready_for_review' : 'awaiting_author',
          noteForAuthor: 'Update the formatting.',
          round: 1,
        },
      ];
    }
    return route.fulfill({ json });
  });

  await page.goto('/en/dashboard');
  const panel = page.locator('#author-next-actions');
  await panel.getByRole('link', { name: /Respond to copyediting/ }).click();
  const markReady = page.getByRole('button', { name: en.Copyedit.markReady });
  await markReady.click();
  await expect(markReady).toHaveCount(0);
  await page.goBack();
  await expect(
    panel.getByText(en.AuthorOnboarding.actions.productionReady),
  ).toBeVisible();
});
