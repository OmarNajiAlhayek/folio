/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/unbound-method */
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { PERMISSION_SLUGS } from '../rbac/permission-slugs';
import type { RequestUser } from '../common/types/request-user';
import { JournalReviewersController } from './journal-reviewers.controller';
import { SubmissionsController } from './submissions.controller';

function mockContext(
  user: RequestUser,
  handler: (...args: unknown[]) => unknown,
  controller:
    | typeof SubmissionsController
    | typeof JournalReviewersController = SubmissionsController,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('SubmissionsController permissions guard', () => {
  const guard = new PermissionsGuard(new Reflector());

  const stranger: RequestUser = {
    sub: 'stranger-1',
    email: 'stranger@test.dev',
    roleSlugs: [],
    permissionSlugs: [],
  };

  it.each([
    JournalReviewersController.prototype.listJournals,
    JournalReviewersController.prototype.listReviewers,
    JournalReviewersController.prototype.getReviewer,
  ])('requires journal-wide queue permission for %p', (handler) => {
    const sectionEditor = {
      ...stranger,
      permissionSlugs: [
        PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE,
        PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER,
      ],
    };
    const journalStaff = {
      ...stranger,
      permissionSlugs: [PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE],
    };
    expect(() =>
      guard.canActivate(
        mockContext(sectionEditor, handler, JournalReviewersController),
      ),
    ).toThrow(ForbiddenException);
    expect(
      guard.canActivate(
        mockContext(journalStaff, handler, JournalReviewersController),
      ),
    ).toBe(true);
  });

  it('findOne denies before service when user has no read slugs', () => {
    expect(() =>
      guard.canActivate(
        mockContext(stranger, SubmissionsController.prototype.findOne),
      ),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'FORBIDDEN',
        }),
      }),
    );
  });

  it('findOne allows when user has a submission read slug', () => {
    const author: RequestUser = {
      sub: 'author-1',
      email: 'author@test.dev',
      roleSlugs: ['author'],
      permissionSlugs: [PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN],
    };
    expect(
      guard.canActivate(
        mockContext(author, SubmissionsController.prototype.findOne),
      ),
    ).toBe(true);
  });

  describe.each([
    [
      'getReviewerDirectory',
      SubmissionsController.prototype.getReviewerDirectory,
    ],
    ['getReviewerDetail', SubmissionsController.prototype.getReviewerDetail],
  ])('%s', (_name, handler) => {
    it('denies without the assign-reviewer slug', () => {
      const reviewer: RequestUser = {
        sub: 'rev-1',
        email: 'rev@test.dev',
        roleSlugs: ['reviewer'],
        permissionSlugs: [PERMISSION_SLUGS.REVIEW_SUBMIT],
      };
      expect(() => guard.canActivate(mockContext(reviewer, handler))).toThrow(
        ForbiddenException,
      );
    });

    it('allows with the assign-reviewer slug', () => {
      const editor: RequestUser = {
        sub: 'editor-1',
        email: 'ed@test.dev',
        roleSlugs: ['editor'],
        permissionSlugs: [PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER],
      };
      expect(guard.canActivate(mockContext(editor, handler))).toBe(true);
    });
  });

  it('findAll denies stranger without list slugs', () => {
    expect(() =>
      guard.canActivate(
        mockContext(stranger, SubmissionsController.prototype.findAll),
      ),
    ).toThrow(ForbiddenException);
  });

  it.each([
    SubmissionsController.prototype.listAuthorNextActions,
    SubmissionsController.prototype.listAuthorManuscripts,
  ])(
    'requires author permission for %p even when the user has an editorial queue',
    (handler) => {
      const editor = {
        ...stranger,
        permissionSlugs: [PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE],
      };
      expect(() => guard.canActivate(mockContext(editor, handler))).toThrow(
        ForbiddenException,
      );
      expect(
        guard.canActivate(
          mockContext(
            {
              ...editor,
              permissionSlugs: [
                ...editor.permissionSlugs,
                PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN,
              ],
            },
            handler,
          ),
        ),
      ).toBe(true);
    },
  );
});
