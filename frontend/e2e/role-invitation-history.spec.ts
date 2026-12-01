import { expect, test } from '@playwright/test';

test('an open editor invitation shows the cancellation reason when another candidate accepts', async ({
  page,
}) => {
  const journal = { slug: 'law', titleEn: 'Law', titleAr: 'Law' };
  const invite = {
    id: 'offer',
    roleSlug: 'editor',
    journal,
    invitedBy: { displayName: 'System', email: 'system@test.local' },
    createdAt: new Date().toISOString(),
  };
  let filled = false;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/role-invitations/offer/accept')) {
      filled = true;
      return route.fulfill({
        status: 400,
        json: {
          code: 'INVITATION_POSITION_FILLED',
          message: 'Invitation is not pending',
        },
      });
    }
    if (path.endsWith('/users/me/role-invitations')) {
      return route.fulfill({
        json: [
          {
            ...invite,
            status: filled ? 'cancelled' : 'invited',
            cancellationReason: filled ? 'position_filled' : null,
            resolvedAt: filled ? new Date().toISOString() : null,
          },
        ],
      });
    }
    if (path.endsWith('/auth/me')) {
      return route.fulfill({
        json: {
          id: 'candidate',
          email: 'candidate@test.local',
          displayName: 'Candidate',
          emailVerified: true,
          profileComplete: true,
          roles: ['author'],
          permissions: [],
          csrfToken: 'test',
        },
      });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/en/dashboard');
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  const history = page
    .locator('details')
    .filter({ hasText: 'Invitation history' });
  await expect(history.getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(
    history.getByText(
      'The editor-in-chief position for this journal has been filled.',
    ),
  ).toBeVisible();
  await expect(history).toContainText('Law');
  await expect(
    page.getByRole('button', { name: 'Accept', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Pending invitations' }),
  ).toHaveCount(0);
});
