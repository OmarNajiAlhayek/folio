import { expect, test, type Page } from '@playwright/test';

const slug = 'review-round-workspace';
const assignments = [
  { id: 'first', round: 0, status: 'completed' },
  { id: 'second', round: 1, status: 'completed' },
  { id: 'third', round: 2, status: 'completed' },
].map((row) => ({
  ...row,
  slug: `assignment-${row.id}`,
  reviewerId: 'same-reviewer',
  reviewer: { displayName: 'Test reviewer' },
}));

async function mockReviewWorkspace(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      '/api/v1/',
      '',
    );
    let json: unknown = [];
    if (path === 'auth/me') {
      json = {
        id: 'editor',
        displayName: 'Test editor',
        emailVerified: true,
        profileComplete: true,
        roleSlugs: ['editor'],
        permissions: [
          'submission.view_editor_queue',
          'submission.assign_reviewer',
          'submission.list_assignments',
          'submission.change_status',
        ],
      };
    } else if (path === `submissions/${slug}`) {
      json = {
        id: 'paper',
        slug,
        authorId: 'author',
        viewerRole: 'editor',
        viewerCanRecordDecision: true,
        title: 'Manuscript with three review rounds',
        abstract: 'Test manuscript abstract',
        status: 'under_review',
        createdAt: '2026-01-01T10:00:00Z',
        updatedAt: '2026-03-01T10:00:00Z',
        revisionRound: 2,
        reviewRoundHistory: [
          {
            round: 0,
            decision: {
              kind: 'revisions_requested',
              revisionSeverity: 'major',
              message: 'First decision letter',
            },
          },
          { round: 1, authorResponse: 'Response to round one' },
        ],
        reviewRoundFiles: assignments.map(({ id, round }) => ({
          id: `manuscript-${id}`,
          originalName: `${id}-manuscript.pdf`,
          kind: 'review_package_snapshot',
          mimeType: 'application/pdf',
          round,
        })),
        files: assignments.map(({ id, round }) => ({
          id: `attachment-${id}`,
          originalName: `${id}-attachment.pdf`,
          kind: 'review_response',
          mimeType: 'application/pdf',
          reviewAssignmentId: id,
          round,
        })),
      };
    } else if (path === `submissions/${slug}/assignments`) {
      json = assignments;
    } else if (path === `submissions/${slug}/reviews`) {
      json = assignments.map((assignment) => ({
        id: `review-${assignment.id}`,
        assignmentId: assignment.id,
        assignment,
        recommendation: 'minor_revisions',
        submittedAt: '2026-01-10T10:00:00Z',
        commentsForAuthor: `${assignment.id} round feedback`,
        commentsToEditorOnly: '',
        releasedToAuthorAt: null,
      }));
    } else if (path === `submissions/${slug}/discussions/stages`) {
      json = ['review'];
    } else if (path === `submissions/${slug}/discussions`) {
      json = assignments.map(({ id, round }) => ({
        id,
        round,
        subject: `${id} round discussion`,
        messages: [],
        closed: false,
        participants: [],
      }));
    }
    return route.fulfill({ json });
  });
}

test('switches reports, files, and discussions together and restores a round from the URL', async ({
  page,
}) => {
  await mockReviewWorkspace(page);
  await page.goto(`/en/submissions/${slug}`);
  const rounds = page.getByRole('region', { name: 'Review rounds' });
  await expect(rounds.getByRole('heading', { name: 'Round 3' })).toBeVisible();
  await expect(
    rounds.getByText('third round feedback', { exact: true }),
  ).toBeVisible();
  await expect(rounds.getByText('third-manuscript.pdf')).toBeVisible();
  await expect(rounds.getByText('third-attachment.pdf')).toBeVisible();
  await expect(rounds.getByText('third round discussion')).toBeVisible();
  await expect(
    rounds.getByRole('button', { name: /assign reviewer/i }),
  ).toBeVisible();

  await rounds
    .getByRole('navigation')
    .getByRole('button', { name: /^Round 1/ })
    .click();
  await expect(page).toHaveURL(/reviewRound=1$/);
  await expect(rounds.getByText('First decision letter')).toBeVisible();
  await expect(
    rounds.getByText('first round feedback', { exact: true }),
  ).toBeVisible();
  await expect(rounds.getByText('first-attachment.pdf')).toBeVisible();
  await expect(rounds.getByText('first round discussion')).toBeVisible();
  await expect(
    rounds.getByText('third round feedback', { exact: true }),
  ).toHaveCount(0);
  await expect(
    rounds.getByRole('button', { name: /assign reviewer/i }),
  ).toHaveCount(0);
  await page.goBack();
  await expect(rounds.getByRole('heading', { name: 'Round 3' })).toBeVisible();

  await page.goto(`/en/submissions/${slug}?reviewRound=2`);
  await page.reload();
  await expect(rounds.getByText('Response to round one')).toBeVisible();
  await expect(
    rounds.getByText('second round feedback', { exact: true }),
  ).toBeVisible();
});

test('selects a past round on a narrow Arabic viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockReviewWorkspace(page);
  await page.goto(`/ar/submissions/${slug}`);
  const rounds = page.getByRole('region', { name: 'جولات التحكيم' });
  const selector = rounds.getByRole('combobox', { name: 'اختر جولة التحكيم' });
  await expect(selector).toBeVisible();
  await selector.focus();
  await selector.press('End');
  await expect(page).toHaveURL(/reviewRound=1$/);
  await expect(
    rounds.getByRole('heading', { name: /الجولة [١1]/ }),
  ).toBeVisible();
  await expect(
    rounds.getByText('first round feedback', { exact: true }),
  ).toBeVisible();
});
