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

const discussionId = (round: number) =>
  `c203ff20-0000-4000-8000-00000000000${round}`;

async function mockReviewWorkspace(page: Page, viewer = 'editor') {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      '/api/v1/',
      '',
    );
    let json: unknown = [];
    if (path === 'auth/me') {
      json = {
        id: viewer,
        displayName: `Test ${viewer}`,
        csrfToken: 'test-csrf',
        emailVerified: true,
        profileComplete: true,
        roleSlugs: [viewer],
        permissions:
          viewer === 'editor'
            ? [
                'submission.view_editor_queue',
                'submission.assign_reviewer',
                'submission.list_assignments',
                'submission.change_status',
              ]
            : [],
      };
    } else if (path === `submissions/${slug}`) {
      json = {
        id: 'paper',
        slug,
        authorId: 'author',
        viewerRole: viewer,
        viewerCanRecordDecision: viewer === 'editor',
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
      json = ['submission', 'review'];
    } else if (path === `submissions/${slug}/discussions`) {
      json =
        new URL(route.request().url()).searchParams.get('stage') === 'review'
          ? assignments.map(({ id, round }) => ({
              id: discussionId(round),
              round,
              subject: `${id} round discussion`,
              messages: [],
              closed: true,
              canReply: true,
              replyReopensDiscussion: viewer !== 'author',
              participants: [],
            }))
          : [];
    } else if (/^assignments\/assignment-\w+\/discussions$/.test(path)) {
      const assignment = assignments.find((item) => path.includes(item.slug));
      json = assignment
        ? [
            {
              id: discussionId(assignment.round),
              round: assignment.round,
              subject: `${assignment.id} round discussion`,
              messages: [],
              closed: false,
              canReply: true,
              participants: [],
            },
          ]
        : [];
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

test('prevents conflicting recipients and leaves past-round threads open to replies', async ({
  page,
}) => {
  await mockReviewWorkspace(page);
  const candidates = [
    {
      id: 'editor',
      displayName: 'Current editor',
      role: 'editor',
      isSelf: true,
    },
    {
      id: 'author',
      displayName: 'Paper author',
      role: 'author',
      incompatibleParticipantIds: ['reviewer', 'reviewer2'],
    },
    {
      id: 'reviewer',
      displayName: 'First reviewer',
      role: 'reviewer',
      incompatibleParticipantIds: ['author', 'reviewer2'],
    },
    {
      id: 'reviewer2',
      displayName: 'Second reviewer',
      role: 'reviewer',
      incompatibleParticipantIds: ['author', 'reviewer'],
    },
  ];
  await page.route('**/discussions/candidates?stage=review', (route) =>
    route.fulfill({ json: candidates }),
  );
  await page.goto(`/en/submissions/${slug}`);
  const rounds = page.getByRole('region', { name: 'Review rounds' });
  await rounds.getByRole('button', { name: 'Add discussion' }).click();
  const author = rounds.getByRole('checkbox', { name: /Paper author/ });
  const reviewer = rounds.getByRole('checkbox', { name: /First reviewer/ });
  await reviewer.check();
  await expect(author).toBeDisabled();
  await expect(
    rounds.getByRole('checkbox', { name: /Second reviewer/ }),
  ).toBeDisabled();
  await expect(
    rounds.getByText('In-app notification recipients'),
  ).toBeVisible();
  await reviewer.uncheck();
  await author.check();
  await expect(reviewer).toBeDisabled();
  await expect(
    rounds.getByText(/Editors authorized to work on this submission/),
  ).toBeVisible();

  await rounds
    .getByRole('navigation')
    .getByRole('button', { name: /^Round 1/ })
    .click();
  await rounds.getByRole('button', { name: 'Show discussion' }).click();
  await expect(
    rounds.getByRole('button', { name: 'Add discussion' }),
  ).toHaveCount(0);
  await rounds
    .getByRole('button', { name: 'first round discussion', exact: true })
    .first()
    .click();
  await expect(rounds.getByRole('textbox', { name: 'Reply' })).toBeVisible();
});

test('restores a reply across panels and rounds and clears it only after sending', async ({
  page,
}) => {
  await mockReviewWorkspace(page);
  let sent = 0;
  await page.route(
    `**/discussions/${discussionId(2)}/messages`,
    async (route) => {
      sent++;
      await route.fulfill(
        sent === 1
          ? { status: 422, json: { message: 'Simulated send failure' } }
          : { json: { id: 'saved' } },
      );
    },
  );
  await page.goto(`/en/submissions/${slug}`);
  const rounds = page.getByRole('region', { name: 'Review rounds' });
  const thread = rounds.getByRole('button', { name: 'third round discussion' });
  const reply = rounds.getByRole('textbox', { name: 'Reply' });
  await thread.click();
  await expect(
    rounds.getByText('Sending this reply reopens the discussion.'),
  ).toBeVisible();
  await reply.fill('Draft reply');
  await rounds.getByLabel('Attachments').setInputFiles({
    name: 'notes.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7'),
  });
  await thread.click();
  await rounds.getByRole('button', { name: 'Show discussion' }).click();
  await thread.first().click();
  await expect(reply).toHaveValue('Draft reply');
  await expect(rounds.getByText('notes.pdf')).toBeVisible();
  await rounds
    .getByRole('navigation')
    .getByRole('button', { name: /^Round 1/ })
    .click();
  await rounds
    .getByRole('navigation')
    .getByRole('button', { name: /^Round 3/ })
    .click();
  await thread.click();
  await expect(reply).toHaveValue('Draft reply');
  await expect(rounds.getByText('notes.pdf')).toBeVisible();
  const send = rounds.getByRole('button', { name: 'Send reply' });
  await send.click();
  await expect.poll(() => sent).toBe(1);
  await expect(reply).toHaveValue('Draft reply');
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => sent).toBe(2);
  await expect(reply).toHaveValue('');
  await expect(rounds.getByText('notes.pdf')).toHaveCount(0);
});

test('focuses the author’s linked discussion and restores the right round in Arabic', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockReviewWorkspace(page, 'author');
  await page.goto(
    `/ar/submissions/${slug}?discussionStage=review&reviewRound=3#discussion-${discussionId(0)}`,
  );
  await expect(page).toHaveURL(/reviewRound=1#discussion-/);
  await expect(
    page.getByRole('heading', { name: 'first round discussion' }),
  ).toBeFocused();
  await expect(
    page.getByText('سيبقى النقاش مغلقًا بعد إرسال هذا الرد.'),
  ).toBeVisible();
  await page
    .getByRole('navigation', { name: 'المناقشات' })
    .getByRole('link', { name: 'مناقشات التقديم' })
    .click();
  await expect(page.locator('#workflow-discussions')).toBeFocused();
  await expect(
    page.getByRole('heading', { name: 'مناقشات التقديم' }),
  ).toBeVisible();
});

test('opens a reviewer’s previous discussion without offering to create one', async ({
  page,
}) => {
  await mockReviewWorkspace(page, 'reviewer');
  await page.route('**/api/v1/assignments/assignment-first', (route) =>
    route.fulfill({
      json: {
        id: 'first',
        slug: 'assignment-first',
        round: 0,
        status: 'completed',
        discussionCanCreate: false,
        submission: {
          id: 'paper',
          title: 'Test manuscript',
          status: 'under_review',
          files: [],
        },
      },
    }),
  );
  await page.goto(
    `/en/assignments/assignment-first/review?discussionStage=review#discussion-${discussionId(0)}`,
  );
  await expect(
    page.getByRole('heading', { name: 'first round discussion' }),
  ).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Reply' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Add discussion' }),
  ).toHaveCount(0);
});
