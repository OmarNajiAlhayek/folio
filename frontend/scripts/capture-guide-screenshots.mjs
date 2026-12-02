import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const baseURL = process.env.FOLIO_GUIDE_URL ?? 'http://localhost:5240';
const credentials = {
  email: process.env.FOLIO_GUIDE_AUTHOR_EMAIL ?? 'author@folio.dev',
  password: process.env.FOLIO_GUIDE_AUTHOR_PASSWORD ?? 'Author123!',
};

async function capture(
  page,
  locale,
  name,
  frame,
  highlights,
  cropToLastHighlight = false,
) {
  await frame.waitFor({ state: 'visible' });
  await page.addStyleTag({
    content: 'nextjs-portal { display: none !important; }',
  });
  await frame.evaluate(async (element) => {
    await document.fonts.ready;
    // Screens reached immediately after navigation can still be fading in.
    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      ancestor.style.setProperty('opacity', '1', 'important');
    }
  });
  for (const locator of highlights) {
    await locator.evaluate((element) => {
      element.style.outline = '3px solid #aa5a04';
      element.style.outlineOffset = '2px';
    });
  }
  const screenshot = await frame.screenshot({ animations: 'disabled' });
  const folder = resolve(root, 'public/guide-screenshots', locale);
  await mkdir(folder, { recursive: true });
  const image = sharp(screenshot);
  if (cropToLastHighlight) {
    const [frameBox, highlightBox, dimensions] = await Promise.all([
      frame.boundingBox(),
      highlights.at(-1).boundingBox(),
      image.metadata(),
    ]);
    const height = Math.min(
      dimensions.height,
      Math.ceil(highlightBox.y - frameBox.y + highlightBox.height + 16),
    );
    image.extract({ left: 0, top: 0, width: dimensions.width, height });
  }
  const { width, height, size } = await image
    .webp({ quality: 84 })
    .toFile(resolve(folder, `${name}.webp`));
  console.log(`${locale}/${name} ${width}×${height} (${size} bytes)`);
}

const browser = await chromium.launch();
try {
  for (const locale of ['en', 'ar']) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 1100 },
      colorScheme: 'light',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto(`/${locale}/register`);
    const registerForm = page.locator('main form');
    await capture(page, locale, 'registration', registerForm, [
      registerForm.locator('[name=orcid]'),
    ]);

    const login = await context.request.post('/api/v1/auth/login', {
      data: credentials,
    });
    if (!login.ok())
      throw new Error(`Seeded author login failed with HTTP ${login.status()}`);
    const profileRoute = '**/api/v1/auth/me';
    await page.route(profileRoute, async (route) => {
      const response = await route.fetch();
      const profile = await response.json();
      // Reproduce a legacy profile that still needs an ORCID iD.
      await route.fulfill({
        response,
        json: { ...profile, orcid: null, profileComplete: false },
      });
    });
    await page.goto(`/${locale}/complete-profile`);
    const profileForm = page.locator('main form');
    await capture(page, locale, 'complete-profile', profileForm, [
      profileForm.locator('[name=orcid]'),
    ]);
    await page.unroute(profileRoute);

    const response = await context.request.get(
      '/api/v1/submissions/author/next-actions',
    );
    if (!response.ok())
      throw new Error(`Author next actions returned HTTP ${response.status()}`);
    const submissions = await response.json();

    await page.goto(`/${locale}/submissions/new?journal=econj`);
    const journal = page.locator('[aria-labelledby=submission-journal-label]');
    const section = page.locator('[aria-labelledby=submission-section-label]');
    await section.click();
    await page.getByRole('option').first().click();
    await capture(
      page,
      locale,
      'journal-section',
      section.locator('xpath=ancestor::section[1]'),
      [journal, section],
    );

    const draft = submissions.find(
      (submission) =>
        submission.status === 'draft' && submission.slug?.startsWith('demo-'),
    );
    if (!draft) throw new Error('The seed account needs a draft manuscript.');
    await page.goto(`/${locale}/submissions/${draft.slug}`);
    const upload = page.locator('[data-field-error="files.manuscript"]');
    await capture(
      page,
      locale,
      'manuscript-upload',
      upload.locator('xpath=ancestor::section[1]'),
      [
        page.locator('[data-field-error="files.cover_letter"]'),
        page.locator('[data-field-error="files.title_page"]'),
        upload,
      ],
      true,
    );

    await page.goto(`/${locale}/dashboard`);
    const dashboard = page.locator('#author-next-actions');
    const revision = dashboard.locator('[data-author-action=revision]').first();
    const waiting = dashboard
      .locator('[data-author-action=review], [data-author-action=submitted]')
      .first();
    await revision.waitFor();
    await capture(
      page,
      locale,
      'dashboard',
      dashboard,
      [revision, waiting],
      true,
    );

    const revisionPath = await revision.getByRole('link').getAttribute('href');
    await page.goto(revisionPath);
    const revisionPanel = page.locator('#review-rounds');
    await capture(page, locale, 'revision', revisionPanel, [
      revisionPanel.locator('section').first(),
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, locale, 'revision-mobile', revisionPanel, [
      revisionPanel.locator('select'),
    ]);
    await context.close();
  }
} finally {
  await browser.close();
}
