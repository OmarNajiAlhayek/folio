import { expect, test, type Page } from '@playwright/test';
import ar from '../messages/ar.json';
import en from '../messages/en.json';
import { CONSTRUCTOR_ENTRY_POINTS_ENABLED } from '../src/lib/constructor-entry-points';
import type { PublicationListItem } from '../src/lib/publication-types';

const author = {
  id: 'landing-author',
  displayName: 'Demo author',
  emailVerified: true,
  profileComplete: true,
  roles: ['author'],
  permissions: ['submission.manage_own'],
};

const articles: PublicationListItem[] = [
  {
    id: 'first',
    slug: 'research-methods',
    title: 'Research methods',
    titleAr: 'مناهج البحث',
    abstract: '',
    publishedAt: '2025-03-12T00:00:00Z',
    journal: {
      slug: 'science',
      titleAr: 'مجلة العلوم',
      titleEn: 'Science journal',
    },
  },
  {
    id: 'second',
    slug: 'applied-statistics',
    title: 'Applied statistics',
    titleAr: ' ',
    abstract: '',
    publishedAt: '2025-03-10T00:00:00Z',
  },
  {
    id: 'third',
    slug: null,
    title: 'Damascus archives',
    abstract: '',
    publishedAt: null,
  },
];

async function mockApi(page: Page, signedIn = false) {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/stream')) return route.abort();
    if (path.endsWith('/auth/me') && signedIn)
      return route.fulfill({ json: author });
    if (path.includes('/auth/'))
      return route.fulfill({ status: 401, json: {} });
    if (path.endsWith('/public/submissions'))
      return route.fulfill({
        json: { items: [], total: 0, limit: 3, offset: 0 },
      });
    return route.fulfill({ json: [] });
  });
}

for (const locale of ['en', 'ar'] as const) {
  const { Home: home } = locale === 'ar' ? ar : en;
  const forward = locale === 'ar' ? 'ArrowLeft' : 'ArrowRight';

  test(`${locale} landing actions, responsive workflow, and stable role preview`, async ({
    page,
  }) => {
    await mockApi(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/' + locale);

    const main = page.getByRole('main');
    const firstStage = CONSTRUCTOR_ENTRY_POINTS_ENABLED
      ? home.timeline.step1Title
      : home.timeline.step1TitleUpload;
    const firstDescription = CONSTRUCTOR_ENTRY_POINTS_ENABLED
      ? home.timeline.step1Desc
      : home.timeline.step1DescUpload;

    await expect(main.getByRole('heading', { name: home.title })).toBeVisible();
    await expect(main.getByRole('link').first()).toHaveAttribute(
      'href',
      '/' + locale + '/publications',
    );
    await expect(
      main.getByRole('link', { name: home.createAccount }),
    ).toHaveAttribute('href', '/' + locale + '/register');
    await expect(main.getByRole('link', { name: home.logIn })).toHaveAttribute(
      'href',
      '/' + locale + '/login',
    );

    const preview = main.getByRole('region', { name: home.simulator.heading });
    const authorTab = preview.getByRole('tab', {
      name: home.simulator.tabs.author,
    });
    const editorTab = preview.getByRole('tab', {
      name: home.simulator.tabs.editor,
      exact: true,
    });
    const progressLabel = CONSTRUCTOR_ENTRY_POINTS_ENABLED
      ? home.simulator.author.milestone
      : home.simulator.author.milestoneUpload;
    await expect(
      preview.getByRole('progressbar', { name: progressLabel }),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const initialHeight = (await preview.boundingBox())?.height;
    await authorTab.press(forward);
    await expect(editorTab).toHaveAttribute('aria-selected', 'true');
    await expect(preview.getByRole('tabpanel')).toHaveCount(1);
    await expect(
      preview.getByRole('progressbar', {
        name: home.simulator.editor.milestone,
      }),
    ).toBeVisible();
    expect((await preview.boundingBox())?.height).toBe(initialHeight);
    await preview
      .getByRole('tab', { name: home.simulator.tabs.reviewer, exact: true })
      .click();
    await expect(
      preview
        .getByRole('tabpanel')
        .getByText(home.simulator.reviewer.statModelValue, { exact: true }),
    ).toBeVisible();
    await preview
      .getByRole('tab', { name: home.simulator.tabs.copyeditor, exact: true })
      .click();
    await expect(
      preview
        .getByRole('tabpanel')
        .getByText(home.simulator.readyValue, { exact: true }),
    ).toBeVisible();

    const workflow = main.getByRole('region', { name: home.timeline.heading });
    await expect(workflow.getByRole('button')).toHaveCount(5);
    await expect(
      workflow.getByRole('button', { name: firstStage, exact: true }),
    ).toHaveAttribute('aria-expanded', 'true');
    await expect(
      workflow.getByRole('region').getByText(firstDescription, { exact: true }),
    ).toBeVisible();
    const peerReview = workflow.getByRole('button', {
      name: home.timeline.step3Title,
      exact: true,
    });
    await peerReview.press('Enter');
    await expect(peerReview).toHaveAttribute('aria-expanded', 'true');
    await expect(
      workflow
        .getByRole('region')
        .getByText(home.timeline.step3Desc, { exact: true }),
    ).toBeVisible();

    await page.setViewportSize({ width: 1440, height: 900 });
    const peerReviewTab = workflow.getByRole('tab', {
      name: home.timeline.step3Title,
      exact: true,
    });
    await expect(peerReviewTab).toHaveAttribute('aria-selected', 'true');
    await peerReviewTab.press(forward);
    await expect(
      workflow.getByRole('tab', {
        name: home.timeline.step4Title,
        exact: true,
      }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(workflow.getByRole('tabpanel')).toHaveText(
      home.timeline.step4Desc,
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      workflow.getByRole('button', {
        name: home.timeline.step4Title,
        exact: true,
      }),
    ).toHaveAttribute('aria-expanded', 'true');
  });
}

test('signed-in visitors keep the catalog action and dashboard navigation', async ({
  page,
}) => {
  await mockApi(page, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/en');
  const main = page.getByRole('main');
  await expect(
    page.getByRole('link', { name: en.Nav.dashboard, exact: true }),
  ).toBeVisible();
  await expect(
    main.getByRole('link', { name: en.Home.browsePublications }),
  ).toHaveAttribute('href', '/en/publications');
  await expect(
    main.getByRole('link', { name: en.Home.createAccount }),
  ).toHaveCount(0);
  await expect(main.getByRole('link', { name: en.Home.logIn })).toHaveCount(0);
});

test('recent publications show loading independently, then localized titles and detail links', async ({
  page,
}) => {
  await mockApi(page);
  let releaseCatalog = () => {};
  const catalogReady = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  await page.route(/\/api\/v1\/public\/submissions\?/, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('limit')).toBe('3');
    expect(query.get('offset')).toBe('0');
    await catalogReady;
    await route.fulfill({
      json: { items: articles, total: 22, limit: 3, offset: 0 },
    });
  });
  await page.goto('/ar');
  const recent = page.getByRole('region', { name: ar.Home.recent.heading });
  try {
    await expect(recent.locator('[aria-busy="true"]')).toBeVisible();
    await expect(recent.getByRole('status')).toHaveText(ar.Home.recent.loading);
    await expect(
      page
        .getByRole('main')
        .getByRole('link', { name: ar.Home.browsePublications }),
    ).toBeVisible();
  } finally {
    releaseCatalog();
  }
  await expect(recent.getByRole('listitem')).toHaveCount(3);
  await expect(
    recent.getByRole('link', { name: /مناهج البحث/ }),
  ).toHaveAttribute('href', '/ar/publications/research-methods');
  await expect(recent.getByText('مجلة العلوم', { exact: true })).toBeVisible();
  await expect(recent.locator('time').first()).toHaveAttribute(
    'datetime',
    articles[0].publishedAt!,
  );
  await expect(
    recent.getByRole('link', { name: 'Applied statistics' }),
  ).toHaveAttribute('href', '/ar/publications/applied-statistics');
  await expect(
    recent.getByRole('link', { name: 'Damascus archives' }),
  ).toHaveAttribute('href', '/ar/publications/third');
  await expect(
    recent.getByRole('link', { name: ar.Home.recent.viewAll }),
  ).toHaveAttribute('href', '/ar/publications');
});

test('recent publications handle one result, empty data, and request failure', async ({
  page,
}) => {
  await mockApi(page);
  let items = articles.slice(0, 1);
  let status = 200;
  await page.route(/\/api\/v1\/public\/submissions\?/, (route) =>
    route.fulfill({
      status,
      json: { items, total: items.length, limit: 3, offset: 0 },
    }),
  );
  const home = en.Home;
  const recent = page.getByRole('region', { name: home.recent.heading });
  await page.goto('/en');
  await expect(recent.getByRole('listitem')).toHaveCount(1);
  await expect(
    recent.getByRole('link', { name: /Research methods/ }),
  ).toHaveAttribute('href', '/en/publications/research-methods');

  items = [];
  await page.reload();
  await expect(recent.getByRole('status')).toHaveText(home.recent.empty);
  await expect(
    recent.getByRole('link', { name: home.recent.viewAll }),
  ).toHaveAttribute('href', '/en/publications');

  status = 503;
  await page.reload();
  await expect(recent.getByRole('status')).toHaveText(home.recent.error);
  await expect(
    recent.getByRole('link', { name: home.recent.viewAll }),
  ).toHaveAttribute('href', '/en/publications');
});
