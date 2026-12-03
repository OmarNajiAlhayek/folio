import type { DataSource } from 'typeorm';
import { JournalSection } from '../entities/journal-section.entity';
import type { SubmissionsService } from '../submissions/submissions.service';
import type { CreateSubmissionDto } from '../submissions/dto/create-submission.dto';
import { SubmissionArticleType } from '../entities/submission-article-type.enum';
import {
  journalSlugOrFallback,
  type SeededPress,
} from '../journals/seed-journals';
import { SAMPLE_AUTHOR } from './accounts';

/** Journal slugs the dev samples are filed under. */
export const SAMPLE_JOURNAL_DEFAULT = 'econj';
export const SAMPLE_JOURNAL_MEDICAL = 'medj';
export const SAMPLE_JOURNAL_EDUCATION = 'eduj';
export const SAMPLE_JOURNAL_LEGAL = 'lawj';
export const SAMPLE_JOURNAL_ENGINEERING = 'engj';

export const SAMPLE_TITLE_PREFIX = '[Demo]';

/** Stable assignment slug for the dev invite sample (matches slugified title). */
export const SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG =
  'demo-open-access-policies-arabic-journals-pending-review--invite';

export const SAMPLE_INVITE_PENDING_LEGACY_TITLE = `${SAMPLE_TITLE_PREFIX} Open-Access Policies in Arabic Peer-Reviewed Journals (Pending Review)`;

export const SAMPLE_DRAFT_TITLE = `${SAMPLE_TITLE_PREFIX} Measuring Digital Learning Competencies Among University Students`;
export const SAMPLE_QUEUE_TITLE = `${SAMPLE_TITLE_PREFIX} Open-Access Policies in Arabic Peer-Reviewed Journals: A Comparative Study`;
export const SAMPLE_REVIEW_TITLE = `${SAMPLE_TITLE_PREFIX} Digital Publishing and Open-Access Policy Frameworks in Arabic Scholarly Journals`;
export const SAMPLE_COMPLETED_TITLE = `${SAMPLE_TITLE_PREFIX} Personal Data Protection in Contemporary Arab Legislation`;
export const SAMPLE_REVISIONS_TITLE = `${SAMPLE_TITLE_PREFIX} The Effect of Immediate Feedback on Student Performance in Large Classes`;
export const SAMPLE_INVITE_PENDING_TITLE = `${SAMPLE_TITLE_PREFIX} Open-Access Policies in Arabic Peer-Reviewed Journals (Pending Review)`;
export const SAMPLE_COPYEDIT_TITLE = `${SAMPLE_TITLE_PREFIX} Improving Wireless Sensor Network Efficiency in Industrial Environments`;
export const SAMPLE_PUBLISHED_TITLE = `${SAMPLE_TITLE_PREFIX} Digital Publishing Policies and Knowledge Economics in Arabic Journals`;
export const SAMPLE_PUBLISHED_PEER_TITLE = `${SAMPLE_TITLE_PREFIX} Open-Access Policies and Knowledge Economics in Arabic Peer-Reviewed Journals`;
export const SAMPLE_PUBLISHED_MEDICAL_TITLE = `${SAMPLE_TITLE_PREFIX} Research Ethics in Small-Sample Clinical Studies`;

/** Arabic + keyword bundles for workflow samples (distinct journals / corpus themes). */
export const SAMPLE_DRAFT_META = {
  titleAr: 'قياس كفايات التعلم الرقمي لدى طلاب المرحلة الجامعية',
  abstractAr:
    'تهدف الدراسة إلى بناء مقياس لكفايات التعلم الرقمي واختبار علاقته بالتحصيل في مقررات التعليم العالي. تتضمن الخطة تطبيق استبانة على 240 طالباً وطالبة في جامعتين سوريتين خلال العام الدراسي 2024–2025، واستخدام التحليل العاملي الاستكشافي للتحقق من بنية المقياس.',
  keywords:
    'digital learning, higher education, scale development, factor analysis, academic achievement',
  keywordsAr:
    'التعلم الرقمي, التعليم العالي, بناء المقاييس, التحليل العاملي, التحصيل الأكاديمي',
  ethicalApprovalReference:
    'تُستكمل موافقة لجنة أخلاقيات البحث قبل توزيع الاستبانة. تتضمن خطة الدراسة موافقة خطية ومشاركة طوعية.',
} as const;

/** Overlaps published open-access sample for corpus-similarity demos. */
export const SAMPLE_QUEUE_META = {
  titleAr: 'سياسات الوصول المفتوح في المجلات المحكّمة العربية: دراسة مقارنة',
  abstractAr:
    'تحلل الدراسة سياسات الإتاحة ورسوم معالجة المقالات في عشر مجلات عربية محكّمة تنشر أبحاثاً اقتصادية خلال الفترة 2020–2024. استندت المقارنة إلى تعليمات النشر وأرشيف الأعداد، وأظهرت أن ست مجلات تتيح النص الكامل فور صدوره دون رسوم على المؤلف. وتوصي الدراسة بإعلان شروط إعادة الاستخدام والإعفاء من الرسوم في صفحات موحدة.',
  keywords:
    'open access, digital publishing, economics, arabic journals, policy',
  keywordsAr:
    'الوصول المفتوح, النشر الرقمي, اقتصاد المعرفة, الدوريات العربية, رسوم النشر',
} as const;

export const SAMPLE_INVITE_PENDING_META = {
  ...SAMPLE_QUEUE_META,
  titleAr: 'إتاحة المقالات وإعادة استخدامها في المجلات العربية المحكّمة',
  abstractAr:
    'تفحص الدراسة شروط إتاحة النص الكامل وإعادة استخدام المقالات في عشر مجلات عربية محكّمة خلال الفترة 2020–2024. قارنت الدراسة التراخيص الظاهرة في صفحات المقالات بتعليمات النشر، ووجدت أن وضوح شروط إعادة الاستخدام يختلف حتى بين الدوريات التي تتيح التنزيل مجاناً.',
} as const;

export const SAMPLE_REVIEW_META = {
  ...SAMPLE_QUEUE_META,
  titleAr: 'أطر سياسات النشر الرقمي والوصول المفتوح في المجلات العلمية العربية',
  abstractAr:
    'تقارن الدراسة أطر النشر الرقمي في ثماني مجلات عربية وست مجلات دولية، بالتركيز على تمويل التحرير والأرشفة الرقمية وشروط الوصول المفتوح. ويشير تحليل سياسات الدوريات إلى أن الدعم المؤسسي يسهّل الإتاحة المجانية، فيما يظل الإفصاح عن تكاليف النشر محدوداً.',
} as const;

export const SAMPLE_COMPLETED_META = {
  titleAr: 'حماية البيانات الشخصية في التشريعات العربية المعاصرة',
  abstractAr:
    'تقارن الدراسة أحكام الموافقة ونقل البيانات عبر الحدود ومسؤولية المتحكم في تشريعات ثلاث دول عربية بمبادئ اللائحة الأوروبية العامة لحماية البيانات. ويبرز التحليل تبايناً في شروط نقل البيانات، ويوصي بتوضيح الضمانات التعاقدية وآليات الاعتراض على معالجة البيانات.',
  keywords:
    'privacy law, data protection, legislation, compliance, arab region',
  keywordsAr:
    'الخصوصية, حماية البيانات الشخصية, القانون المقارن, الامتثال, نقل البيانات عبر الحدود',
} as const;

export const SAMPLE_REVISIONS_META = {
  titleAr: 'تأثير التغذية الراجعة الفورية على أداء الطلاب في الفصول الكبيرة',
  abstractAr:
    'تقيّم الدراسة أثر التغذية الراجعة الفورية في مقرر جامعي تمهيدي في الإحصاء. شملت المقارنة 118 طالباً وطالبة في شعبتين دراسيتين على مدى ثمانية أسابيع. ظهر فرق لصالح شعبة التغذية الراجعة الفورية في الاختبارات القصيرة، بينما تقاربت درجات المشروع النهائي.',
  keywords:
    'formative assessment, feedback, large classes, pedagogy, learning outcomes',
  keywordsAr:
    'التقويم التكويني, التغذية الراجعة, الشعب الكبيرة, تدريس الإحصاء, نواتج التعلم',
  ethicalApprovalReference:
    'موافقة لجنة أخلاقيات البحث بالكلية (EDU-2025-014). حُلّلت الدرجات بعد إزالة معرّفات المشاركين وبموافقتهم.',
} as const;

export const SAMPLE_COPYEDIT_META = {
  titleAr: 'تحسين كفاءة شبكات الاستشعار اللاسلكية في البيئات الصناعية',
  abstractAr:
    'يقترح البحث بروتوكولاً لاختيار مسار الإرسال استناداً إلى الطاقة المتبقية في العقد وجودة الوصلة. في محاكاة لشبكة من 60 عقدة استشعار ضمن ثلاثة مستويات من حمل البيانات، انخفض استهلاك الطاقة مقارنة بالتوجيه بأقصر مسار، مع زيادة طفيفة في زمن الاستجابة عند الحمل الأعلى.',
  keywords:
    'wireless sensor networks, industrial IoT, energy efficiency, routing, reliability',
  keywordsAr:
    'شبكات الاستشعار اللاسلكية, إنترنت الأشياء الصناعي, كفاءة الطاقة, بروتوكولات التوجيه, موثوقية الاتصال',
} as const;

/** Arabic + keyword bundles for published-catalog samples (distinct embeddings). */
export const SAMPLE_PUB1_META = {
  titleAr: 'سياسات النشر الرقمي والاقتصاد المعرفي في المجلات العربية',
  abstractAr:
    'حلّلت الدراسة تعليمات النشر وسجلات الأعداد في عشر مجلات عربية ودولية تنشر بحوثاً اقتصادية في الفترة 2020–2024. وميّزت بين الدوريات التي يغطي دعم الجامعة تكاليفها وتلك التي تعتمد على رسوم معالجة المقالات. ارتبط الدعم المؤسسي بإتاحة النص الكامل فور النشر دون رسوم على الباحثين.',
  keywords:
    'open access, digital publishing, economics, arabic journals, policy',
  keywordsAr: SAMPLE_QUEUE_META.keywordsAr,
} as const;

/** Near-duplicate of SAMPLE_PUB1_META for related-articles / semantic similarity demos. */
export const SAMPLE_PUB2_META = {
  titleAr:
    'سياسات الوصول المفتوح والاقتصاد المعرفي في المجلات العربية المحكّمة',
  abstractAr:
    'تبحث الدراسة أثر سياسات الوصول المفتوح في تداول البحوث الاقتصادية المنشورة في عشر مجلات عربية محكّمة بين عامي 2020 و2024. قارنت الدراسة الرسوم وشروط الإتاحة ورخص إعادة الاستخدام، فوجدت أن إتاحة النص الكامل أكثر شيوعاً من التصريح برخصة واضحة. وتقترح نشر شروط الترخيص والإعفاء من الرسوم بجانب تعليمات المؤلفين.',
  keywords:
    'open access, digital publishing, economics, arabic journals, policy',
  keywordsAr: SAMPLE_QUEUE_META.keywordsAr,
} as const;

export const SAMPLE_PUB3_META = {
  articleType: SubmissionArticleType.REVIEW_ARTICLE,
  titleAr: 'أخلاقيات البحوث السريرية ذات العينات الصغيرة',
  abstractAr:
    'تراجع المقالة الإرشادات المنشورة بشأن الموافقة المستنيرة وسرية البيانات في الدراسات السريرية صغيرة العينة في المستشفيات التعليمية. وتوضح كيف قد يؤدي الجمع بين العمر والتشخيص النادر إلى كشف هوية المشارك، وتوصي بتجميع الفئات العمرية والحد من البيانات الفردية في الجداول المنشورة.',
  // Exactly five per language — `assertReadyForSubmit` rejects any other count.
  keywords:
    'clinical research, research ethics, small samples, IRB, informed consent',
  keywordsAr:
    'البحوث السريرية, أخلاقيات البحث, العينات الصغيرة, لجان الأخلاقيات, الموافقة المستنيرة',
} as const;

export type SampleMetaOverrides = Pick<
  CreateSubmissionDto,
  | 'titleAr'
  | 'abstractAr'
  | 'keywords'
  | 'keywordsAr'
  | 'articleType'
  | 'ethicalApprovalReference'
>;

/**
 * The journal a demo manuscript is created in. `submissions.journal_id` is
 * NOT NULL, so this stands in for the choice a real author makes in the picker.
 */
export function seedJournalId(
  press: SeededPress,
  journalSlug?: string | null,
): string {
  const slug = journalSlugOrFallback(journalSlug);
  const journal = press.journalsBySlug.get(slug);
  if (!journal) {
    throw new Error(`Seed: no journal row for slug "${slug}"`);
  }
  return journal.id;
}

/** Journal form fields for a published sample; overrides generic Arabic boilerplate. */
export function samplePublicationMetadata(
  journalId: string,
  overrides: SampleMetaOverrides,
): Omit<CreateSubmissionDto, 'title' | 'abstract'> {
  return { ...sampleJournalMetadata(journalId), ...overrides };
}

/** Shared journal form fields; pair with a SAMPLE_*_META bundle for Arabic text. */
export function sampleJournalMetadata(
  journalId: string,
  author = SAMPLE_AUTHOR,
): Omit<
  CreateSubmissionDto,
  'title' | 'abstract' | 'titleAr' | 'abstractAr' | 'keywords' | 'keywordsAr'
> {
  return {
    journalId,
    articleType: SubmissionArticleType.ORIGINAL_RESEARCH,
    contributors: [
      {
        fullName: author.displayName,
        email: author.email,
        affiliation: author.affiliation,
        sortOrder: 0,
        isCorresponding: true,
      },
    ],
    fundingStatement: 'لم يتلقَّ البحث تمويلاً خارجياً.',
    conflictOfInterestStatement: 'يصرّح المؤلف بعدم وجود تضارب في المصالح.',
    ethicalApprovalReference:
      'لا تنطبق الموافقة الأخلاقية. لا تشمل الدراسة مشاركين بشريين أو تجارب على الحيوانات.',
    originalityConfirmed: true,
    aiUsageStatement:
      'لم تُستخدم أدوات الذكاء الاصطناعي التوليدي في إعداد المخطوطة أو تحليل البيانات.',
  };
}

/** Use the same section selection and routing as the author submission form. */
export async function createSampleSubmission(
  db: DataSource,
  submissions: SubmissionsService,
  authorId: string,
  dto: CreateSubmissionDto,
) {
  const section = await db.getRepository(JournalSection).findOneByOrFail({
    journalId: dto.journalId,
    nameEn: dto.title === SAMPLE_QUEUE_TITLE ? 'Reviews' : 'Research articles',
  });
  return submissions.create(authorId, { ...dto, sectionId: section.id });
}
