import { MigrationInterface, QueryRunner } from 'typeorm';

const templates = [
  {
    key: 'submission-under-review',
    subject: 'بدأ تحكيم المخطوط «{{submissionTitle}}»',
    recipient: '{{authorDisplayName}}',
    message: 'بدأ التحكيم العلمي لمخطوطكم «{{submissionTitle}}».',
    link: 'submissionUrl',
    action: 'عرض المخطوط',
  },
  {
    key: 'submission-published',
    subject: 'نُشر المخطوط «{{submissionTitle}}»',
    recipient: '{{authorDisplayName}}',
    message: 'نُشر مخطوطكم «{{submissionTitle}}» في مجلة جامعة دمشق.',
    link: 'publicationUrl',
    action: 'قراءة البحث المنشور',
  },
  {
    key: 'review-submitted',
    subject: 'وصول تقرير تحكيم للمخطوط «{{submissionTitle}}»',
    recipient: '{{editorDisplayName}}',
    message:
      'أرسل {{reviewerDisplayName}} تقرير تحكيم المخطوط «{{submissionTitle}}».',
    link: 'submissionUrl',
    action: 'عرض المخطوط',
  },
  {
    key: 'review-invitation-accepted',
    subject: 'قبول دعوة تحكيم المخطوط «{{submissionTitle}}»',
    recipient: '{{editorDisplayName}}',
    message:
      'وافق {{reviewerDisplayName}} على تحكيم المخطوط «{{submissionTitle}}».',
    link: 'submissionUrl',
    action: 'عرض المخطوط',
  },
  {
    key: 'review-invitation-declined',
    subject: 'اعتذار عن تحكيم المخطوط «{{submissionTitle}}»',
    recipient: '{{editorDisplayName}}',
    message:
      'اعتذر {{reviewerDisplayName}} عن تحكيم المخطوط «{{submissionTitle}}». قد تحتاجون إلى اختيار محكّم آخر.',
    link: 'submissionUrl',
    action: 'عرض المخطوط',
  },
  {
    key: 'role-invitation',
    subject: 'دعوة للانضمام إلى مجلة جامعة دمشق بصفة {{roleLabel}}',
    recipient: '{{inviteeDisplayName}}',
    message:
      'دعاكم {{invitedByDisplayName}} للانضمام إلى مجلة جامعة دمشق بصفة {{roleLabel}}. يمكنكم قبول الدعوة أو رفضها من لوحة التحكم.',
    link: 'dashboardUrl',
    action: 'فتح لوحة التحكم',
  },
];

export class ArWorkflowEmailTemplates1783700000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    for (const {
      key,
      subject,
      recipient,
      message,
      link,
      action,
    } of templates) {
      const greeting = `مرحباً ${recipient}،`;
      const signature = 'هيئة تحرير مجلة جامعة دمشق';
      const html = `{{#> folio-email-layout dir="rtl" lang="ar"}}
<p>${greeting}</p>
<p>${message}</p>
{{> folio-email-button href=${link} label="${action}" align="right"}}
<p>${signature}</p>
{{/folio-email-layout}}`;
      const text = `${greeting}\n\n${message}\n\n${action}: {{${link}}}\n\n${signature}`;
      await queryRunner.query(
        `INSERT INTO "email"."email_template"
          ("template_key", "locale", "subject_template", "html_body", "text_body")
         VALUES ($1, 'ar', $2, $3, $4)
         ON CONFLICT ("template_key", "locale") DO NOTHING`,
        [key, subject, html, text],
      );
    }
  }

  async down(): Promise<void> {
    // These rows may predate the migration or contain later editorial changes.
  }
}
