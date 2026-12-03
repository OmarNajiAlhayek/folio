import * as Handlebars from 'handlebars';
import type { AdminEmailTemplateDraft } from '@folio/shared';
import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { unwrapPgQueryRows } from '../common/unwrap-pg-query-rows';
import { findUnknownHandlebarsVariables } from '../common/handlebars-variables.util';
import { registerFolioEmailPartials } from '@folio/shared/email/register-folio-email-partials';
import { TemplatesService } from '../templates/templates.service';
import {
  type AdminEmailTemplateKey,
  isAdminEmailTemplateKey,
} from './admin-email.constants';

export type ReminderPolicyView = {
  id: number;
  reviewDueInDays: number;
  updatedAt: string;
};

export type EmailTemplateView = {
  availableVariables: string[];
  templateKey: string;
  locale: string;
  subjectTemplate: string;
  htmlBody: string;
  textBody: string;
  updatedAt: string;
};

export type RenderedTemplateView = {
  subject: string;
  html: string;
  text: string;
};

const PREVIEW_CONTEXT: Record<
  AdminEmailTemplateKey,
  Record<string, unknown>
> = {
  'reviewer-invited': {
    reviewerDisplayName: 'Dr. Example Reviewer',
    submissionTitle: 'Sample manuscript title (preview)',
    acceptUrl: 'https://example.org/en/assignments/preview-asg/invite',
    declineUrl: 'https://example.org/en/assignments/preview-asg/invite',
  },
  'reminder-due': {
    reviewerDisplayName: 'Dr. Example Reviewer',
    submissionTitle: 'Sample manuscript title (preview)',
    assignmentUrl: 'https://example.org/preview/assignments/asg-preview',
    dueAt: '2026-12-15T00:00:00.000Z',
    isOverdue: false,
  },
  'copyedit-assigned': {
    copyeditorDisplayName: 'P. Copyeditor',
    submissionTitle: 'Sample manuscript title (preview)',
    workbenchUrl: 'https://example.org/preview/copyedit-assignments/ce-preview',
    assignedByDisplayName: 'Editor Example',
  },
  'copyedit-queries-sent': {
    authorDisplayName: 'Author Example',
    copyeditorDisplayName: 'P. Copyeditor',
    submissionTitle: 'Sample manuscript title (preview)',
    round: 1,
    noteExcerpt: 'Please revise the abstract wording on page 2.',
    submissionUrl: 'https://example.org/preview/submissions/sample',
  },
  'copyedit-author-ready': {
    copyeditorDisplayName: 'P. Copyeditor',
    authorDisplayName: 'Author Example',
    submissionTitle: 'Sample manuscript title (preview)',
    round: 1,
    workbenchUrl: 'https://example.org/preview/copyedit-assignments/ce-preview',
  },
  'submission-submitted': {
    editorDisplayName: 'Editor Example',
    authorDisplayName: 'Author Example',
    submissionTitle: 'Sample manuscript title (preview)',
    isResubmission: false,
    editorQueueUrl: 'https://example.org/preview/submissions/sample',
  },
  'submission-decision': {
    authorDisplayName: 'Author Example',
    submissionTitle: 'Sample manuscript title (preview)',
    submissionUrl: 'https://example.org/preview/submissions/sample',
    decidedByDisplayName: 'Editor Example',
    isAccepted: true,
    isRejected: false,
    isRevisionsRequested: false,
    messageForAuthor:
      'Please address the reviewers’ comments on methodology before resubmitting.',
    hasMessageForAuthor: true,
    isDeskReject: false,
    isMajorRevision: false,
    hasReviewFiles: true,
    reviewFileCount: 1,
  },
  'submission-under-review': {
    authorDisplayName: 'Author Example',
    submissionTitle: 'Sample manuscript title (preview)',
    submissionUrl: 'https://example.org/preview/submissions/sample',
    initiatedByDisplayName: 'Editor Example',
    trigger: 'editor',
    isEditorTrigger: true,
    isReviewerAcceptTrigger: false,
  },
  'review-submitted': {
    editorDisplayName: 'Editor Example',
    reviewerDisplayName: 'Dr. Example Reviewer',
    submissionTitle: 'Sample manuscript title (preview)',
    submissionUrl: 'https://example.org/preview/submissions/sample',
  },
  'review-invitation-accepted': {
    editorDisplayName: 'Editor Example',
    reviewerDisplayName: 'Dr. Example Reviewer',
    submissionTitle: 'Sample manuscript title (preview)',
    submissionUrl: 'https://example.org/preview/submissions/sample',
  },
  'review-invitation-declined': {
    editorDisplayName: 'Editor Example',
    reviewerDisplayName: 'Dr. Example Reviewer',
    submissionTitle: 'Sample manuscript title (preview)',
    submissionUrl: 'https://example.org/preview/submissions/sample',
  },
  'submission-published': {
    authorDisplayName: 'Author Example',
    submissionTitle: 'Sample manuscript title (preview)',
    publicationUrl: 'https://example.org/preview/publications/sample',
  },
  'role-invitation': {
    inviteeDisplayName: 'Editor Example',
    invitedByDisplayName: 'Journal Manager',
    roleLabel: 'editor',
    dashboardUrl: 'https://example.org/preview/dashboard',
  },
  'role-removed': {
    displayName: 'Editor Example',
    removedByDisplayName: 'Journal Manager',
    roleLabels: 'reviewer',
    multipleRoles: false,
    loginUrl: 'https://example.org/preview/login',
  },
};

@Injectable()
export class AdminEmailService {
  private readonly logger = new Logger(AdminEmailService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly templatesService: TemplatesService,
  ) {}

  private isoFromRowTimestamptz(row: Record<string, unknown>): string {
    const direct =
      row.updated_at ?? row.Updated_at ?? row.updatedAt ?? row.UpdatedAt;
    const tryVal = (v: unknown): string | null => {
      if (v instanceof Date && !Number.isNaN(v.getTime())) {
        return v.toISOString();
      }
      if (typeof v === 'string') {
        const d = new Date(v);
        if (!Number.isNaN(d.getTime())) return d.toISOString();
      }
      return null;
    };
    const fromDirect = tryVal(direct);
    if (fromDirect) return fromDirect;
    for (const [key, val] of Object.entries(row)) {
      if (!/updated/i.test(key)) continue;
      const parsed = tryVal(val);
      if (parsed) return parsed;
    }
    this.logger.error(
      `Could not parse timestamptz; keys=${Object.keys(row).join(',')}`,
    );
    throw new InternalServerErrorException({
      message: 'Unexpected database row shape for timestamp',
      code: 'EMAIL_ROW_TIMESTAMP',
    });
  }

  private optimisticUpdatedAtWhere(bindParam: string): string {
    return `date_trunc('milliseconds', "updated_at") = date_trunc('milliseconds', ${bindParam}::timestamptz)`;
  }

  assertTemplateKey(key: string): asserts key is AdminEmailTemplateKey {
    if (!isAdminEmailTemplateKey(key)) {
      throw new UnprocessableEntityException({
        message: 'Invalid email template key',
        code: 'INVALID_TEMPLATE_KEY',
      });
    }
  }

  private normalizeTemplateLocale(localeRaw?: string): 'en' | 'ar' {
    return localeRaw === 'ar' ? 'ar' : 'en';
  }

  private renderValidatedDraft(
    key: AdminEmailTemplateKey,
    { subjectTemplate, htmlBody, textBody }: AdminEmailTemplateDraft,
    isOverdue?: boolean,
  ): RenderedTemplateView {
    const ctx = this.previewContext(key, isOverdue);
    const allowed = Object.keys(ctx);
    let rendered: RenderedTemplateView;
    try {
      registerFolioEmailPartials(Handlebars);
      rendered = {
        subject: Handlebars.compile(subjectTemplate)(ctx),
        html: Handlebars.compile(htmlBody)(ctx),
        text: Handlebars.compile(textBody)(ctx),
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new UnprocessableEntityException({
        message: `Template failed to compile: ${msg}`,
        code: 'TEMPLATE_COMPILE_ERROR',
      });
    }

    const unknown = [
      ...findUnknownHandlebarsVariables(subjectTemplate, allowed),
      ...findUnknownHandlebarsVariables(htmlBody, allowed),
      ...findUnknownHandlebarsVariables(textBody, allowed),
    ];
    const unique = [...new Set(unknown)].sort();
    if (unique.length > 0) {
      throw new UnprocessableEntityException({
        message: `Template references unknown variables: ${unique.join(', ')}`,
        code: 'TEMPLATE_UNKNOWN_VARIABLE',
      });
    }
    return rendered;
  }

  private previewContext(key: AdminEmailTemplateKey, isOverdue?: boolean) {
    const context = { ...PREVIEW_CONTEXT[key] };
    if (key === 'reminder-due' && typeof isOverdue === 'boolean') {
      context.isOverdue = isOverdue;
    }
    return context;
  }

  async getReminderPolicy(): Promise<ReminderPolicyView> {
    const rows = (await this.dataSource.query(
      `SELECT id, review_due_in_days,
              date_trunc('milliseconds', updated_at) AS updated_at
         FROM "email"."email_reminder_policy"
        WHERE id = 1
        LIMIT 1`,
    )) as Array<{
      id: number;
      review_due_in_days: number;
      updated_at: Date;
    }>;
    if (rows.length === 0) {
      throw new NotFoundException({
        message: 'Reminder policy not found; run email-service migrations',
        code: 'EMAIL_POLICY_NOT_FOUND',
      });
    }
    const r = rows[0];
    return {
      id: r.id,
      reviewDueInDays: r.review_due_in_days,
      updatedAt: this.isoFromRowTimestamptz(r as Record<string, unknown>),
    };
  }

  async patchReminderPolicy(
    reviewDueInDays: number,
    expectedUpdatedAt: string,
  ): Promise<ReminderPolicyView> {
    const expected = new Date(expectedUpdatedAt);
    if (Number.isNaN(expected.getTime())) {
      throw new UnprocessableEntityException({
        message: 'expectedUpdatedAt is not a valid datetime',
        code: 'INVALID_EXPECTED_UPDATED_AT',
      });
    }
    const raw = await this.dataSource.query(
      `UPDATE "email"."email_reminder_policy"
          SET "review_due_in_days" = $1, "updated_at" = now()
        WHERE "id" = 1 AND ${this.optimisticUpdatedAtWhere('$2')}
        RETURNING "id", "review_due_in_days",
                  date_trunc('milliseconds', updated_at) AS updated_at`,
      [reviewDueInDays, expected.toISOString()],
    );
    const updated = unwrapPgQueryRows(raw) as Array<{
      id: number;
      review_due_in_days: number;
      updated_at: Date;
    }>;
    if (updated.length === 0) {
      throw new ConflictException({
        message:
          'Reminder policy was changed by someone else. Refresh and try again.',
        code: 'EMAIL_POLICY_CONFLICT',
      });
    }
    const r = updated[0];
    return {
      id: r.id,
      reviewDueInDays: r.review_due_in_days,
      updatedAt: this.isoFromRowTimestamptz(r as Record<string, unknown>),
    };
  }

  async getTemplate(
    templateKey: string,
    localeRaw?: string,
  ): Promise<EmailTemplateView> {
    this.assertTemplateKey(templateKey);
    const locale = this.normalizeTemplateLocale(localeRaw);
    const rows = (await this.dataSource.query(
      `SELECT template_key, locale, subject_template, html_body, text_body,
              date_trunc('milliseconds', updated_at) AS updated_at
         FROM "email"."email_template"
        WHERE template_key = $1 AND locale = $2
        LIMIT 1`,
      [templateKey, locale],
    )) as Array<{
      template_key: string;
      locale: string;
      subject_template: string;
      html_body: string;
      text_body: string;
      updated_at: Date;
    }>;
    if (rows.length === 0) {
      throw new NotFoundException({
        message: 'Email template not found',
        code: 'EMAIL_TEMPLATE_NOT_FOUND',
      });
    }
    const r = rows[0];
    return {
      templateKey: r.template_key,
      availableVariables: Object.keys(PREVIEW_CONTEXT[templateKey]),
      locale: r.locale,
      subjectTemplate: r.subject_template,
      htmlBody: r.html_body,
      textBody: r.text_body,
      updatedAt: this.isoFromRowTimestamptz(r as Record<string, unknown>),
    };
  }

  async patchTemplate(
    templateKey: string,
    localeRaw: string | undefined,
    subjectTemplate: string,
    htmlBody: string,
    textBody: string,
    expectedUpdatedAt: string,
  ): Promise<EmailTemplateView> {
    this.assertTemplateKey(templateKey);
    const locale = this.normalizeTemplateLocale(localeRaw);
    this.renderValidatedDraft(templateKey, {
      subjectTemplate,
      htmlBody,
      textBody,
    });
    const expected = new Date(expectedUpdatedAt);
    if (Number.isNaN(expected.getTime())) {
      throw new UnprocessableEntityException({
        message: 'expectedUpdatedAt is not a valid datetime',
        code: 'INVALID_EXPECTED_UPDATED_AT',
      });
    }
    const raw = await this.dataSource.query(
      `UPDATE "email"."email_template"
          SET "subject_template" = $1,
              "html_body" = $2,
              "text_body" = $3,
              "updated_at" = now()
        WHERE "template_key" = $4 AND "locale" = $5 AND ${this.optimisticUpdatedAtWhere('$6')}
        RETURNING "template_key", "locale", "subject_template", "html_body", "text_body",
                  date_trunc('milliseconds', updated_at) AS updated_at`,
      [
        subjectTemplate,
        htmlBody,
        textBody,
        templateKey,
        locale,
        expected.toISOString(),
      ],
    );
    const updated = unwrapPgQueryRows(raw) as Array<{
      template_key: string;
      locale: string;
      subject_template: string;
      html_body: string;
      text_body: string;
      updated_at: Date;
    }>;
    if (updated.length === 0) {
      throw new ConflictException({
        message: 'Template was changed by someone else. Refresh and try again.',
        code: 'EMAIL_TEMPLATE_CONFLICT',
      });
    }
    const r = updated[0];
    return {
      templateKey: r.template_key,
      availableVariables: Object.keys(PREVIEW_CONTEXT[templateKey]),
      locale: r.locale,
      subjectTemplate: r.subject_template,
      htmlBody: r.html_body,
      textBody: r.text_body,
      updatedAt: this.isoFromRowTimestamptz(r as Record<string, unknown>),
    };
  }

  async previewTemplate(
    templateKey: string,
    isOverdue: boolean | undefined,
    localeRaw?: string,
    draft?: AdminEmailTemplateDraft,
  ): Promise<RenderedTemplateView> {
    this.assertTemplateKey(templateKey);
    if (draft) return this.renderValidatedDraft(templateKey, draft, isOverdue);
    let locale = this.normalizeTemplateLocale(localeRaw);
    let rows = (await this.dataSource.query(
      `SELECT subject_template, html_body, text_body
         FROM "email"."email_template"
        WHERE template_key = $1 AND locale = $2
        LIMIT 1`,
      [templateKey, locale],
    )) as Array<{
      subject_template: string;
      html_body: string;
      text_body: string;
    }>;
    if (rows.length === 0 && locale === 'ar') {
      locale = 'en';
      rows = (await this.dataSource.query(
        `SELECT subject_template, html_body, text_body
           FROM "email"."email_template"
          WHERE template_key = $1 AND locale = $2
          LIMIT 1`,
        [templateKey, locale],
      )) as Array<{
        subject_template: string;
        html_body: string;
        text_body: string;
      }>;
    }
    if (rows.length === 0) {
      throw new NotFoundException({
        message: 'Email template not found',
        code: 'EMAIL_TEMPLATE_NOT_FOUND',
      });
    }
    try {
      return await this.templatesService.render(
        templateKey,
        locale,
        this.previewContext(templateKey, isOverdue),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new UnprocessableEntityException({
        message: `Template render failed: ${msg}`,
        code: 'TEMPLATE_RENDER_ERROR',
      });
    }
  }
}
