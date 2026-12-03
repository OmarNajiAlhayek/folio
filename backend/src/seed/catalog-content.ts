import { SubmissionArticleType } from '../entities/submission-article-type.enum';

export const CATALOG_SAMPLE_PREFIX = '[Demo catalog]';

export const CATALOG_OVERLAP_SOURCE = 0;
export const CATALOG_OVERLAP_REVIEW = 14;

const OVERLAP_PASSAGES: Record<string, string> = {
  artsj:
    'جُمعت الروايات الشفهية من سكان ثلاثة أحياء قديمة في دمشق، ثم رُبطت أسماء الأسواق والمعالم الواردة فيها بالخرائط التاريخية. أظهر الترميز أن أسماء الدكاكين تظهر في شهادات السكان بوصفها نقاطاً مرجعية لتنظيم وصف مسارات التنقل اليومية داخل الحي.',
  hisj: 'يسجل دفتر الجمارك انتقال القوافل بين خان أسعد باشا والأسواق المحيطة بباب الجابية في أواخر العهد العثماني. سمحت مقارنة تواريخ القيد بفصل الرسوم المرتبطة بمواسم الحبوب عن الرسوم التي جُمعت من تجار الأقمشة على مدار السنة.',
  basj: 'استُخدمت عقد متساوية المسافات لتقريب دالة كثيرة التغير قرب أطراف المجال العددي. أظهرت المقارنة مع عقد تشيبيشيف أن زيادة درجة كثير الحدود قد تضخم الخطأ عند الحواف، حتى عندما يتناقص متوسط الخطأ في الجزء الأوسط من المجال.',
  econj:
    'حللت الدراسة سجلات إنفاق الأسر حسب مجموعات السلع الأساسية على مدى أربعة فصول متتالية. تبين أن أسراً كثيرة أعادت توزيع الإنفاق الشهري بين الغذاء والنقل عند ارتفاع الأسعار، وأن قياس الإنفاق الإجمالي وحده أخفى اختلاف الاستجابة بين الشرائح.',
  eduj: 'قورنت تعليقات مكتوبة على التمارين الأسبوعية مع جلسات تغذية راجعة قصيرة في مقرر جامعي تمهيدي. احتُفظ بمعايير التصحيح نفسها في المجموعتين، واستُخدمت أمثلة محلولة من الأسبوع السابق لقياس قدرة الطلبة على نقل التصحيح إلى مسائل جديدة.',
  agrj: 'وُزعت مجسات رطوبة التربة عند عمقين تحت أشجار الزيتون وفي المسافات الفاصلة بينها. بيّنت القراءات الصباحية أن مواقع القياس القريبة من الجذوع تحتفظ بالرطوبة مدة أطول بعد الري، وهو فرق لا يظهر عند أخذ متوسط واحد لكامل البستان.',
  medj: 'قُيّمت نشرات معلومات المرضى عبر فحص وضوح العناوين وحجم الخط وطريقة شرح المصطلحات الطبية. ظهرت أكثر مشكلات القراءة في الفقرات التي تجمع تعليمات المتابعة ومواعيد المراجعة في جملة واحدة، ما جعل ترتيب الإجراءات صعباً على قارئ النشرة.',
  lawj: 'تتبعت الدراسة بنود الموافقة على معالجة البيانات في مجموعة من نماذج العقود الإلكترونية. ظهر أن الإحالة إلى سياسة خصوصية منفصلة لا تكفي لتحديد غرض جمع البيانات عندما ترد أغراض متعددة في وثيقة واحدة ويُطلب قبولها جميعاً دفعة واحدة.',
  engj: 'قيس تغير درجة الحرارة داخل ثلاث كتل سكنية لها مساحات متقاربة وتختلف في اتجاه النوافذ وعمق المصاطب. بيّنت المحاكاة أن التظليل وقت الظهيرة يخفض الحمل الحراري خلال ساعات الذروة عندما يتزامن مع التهوية الطبيعية في الصباح.',
};

export function catalogOverlapPassage(slug: string, index: number): string {
  return index === CATALOG_OVERLAP_SOURCE || index === CATALOG_OVERLAP_REVIEW
    ? OVERLAP_PASSAGES[slug]
    : '';
}

const TOPICS: Record<string, readonly (readonly [string, string])[]> = {
  artsj: [
    ['Oral history and urban memory', 'التاريخ الشفهي والذاكرة المدينية'],
    [
      'Translation of idioms in contemporary fiction',
      'ترجمة التعابير الاصطلاحية في الرواية المعاصرة',
    ],
    [
      'Narrative voice in Syrian short stories',
      'الصوت السردي في القصة السورية القصيرة',
    ],
    [
      'Accessibility in digital museum collections',
      'الإتاحة في مجموعات المتاحف الرقمية',
    ],
  ],
  hisj: [
    [
      'Damascus trade routes in Ottoman registers',
      'طرق التجارة الدمشقية في السجلات العثمانية',
    ],
    [
      'Water distribution in historical Aleppo',
      'توزيع المياه في حلب التاريخية',
    ],
    [
      'Endowment records and neighborhood change',
      'سجلات الأوقاف وتحولات الأحياء',
    ],
    [
      'Early twentieth-century Syrian newspapers',
      'الصحف السورية في أوائل القرن العشرين',
    ],
  ],
  basj: [
    [
      'Numerical stability of interpolation methods',
      'الاستقرار العددي لطرق الاستيفاء',
    ],
    ['Optical properties of thin films', 'الخصائص البصرية للأغشية الرقيقة'],
    [
      'Uncertainty in rainfall time series',
      'عدم اليقين في السلاسل الزمنية للهطول المطري',
    ],
    [
      'Graph metrics for sparse networks',
      'مقاييس الرسوم البيانية للشبكات المتناثرة',
    ],
  ],
  econj: [
    ['Household spending and consumer prices', 'إنفاق الأسر وأسعار المستهلك'],
    [
      'Digital payment adoption in small enterprises',
      'تبني الدفع الرقمي في المنشآت الصغيرة',
    ],
    [
      'Local public investment and regional growth',
      'الاستثمار العام المحلي والنمو الإقليمي',
    ],
    [
      'Employment transitions among graduates',
      'الانتقال إلى سوق العمل لدى الخريجين',
    ],
  ],
  eduj: [
    [
      'Formative feedback in university classrooms',
      'التغذية الراجعة التكوينية في القاعات الجامعية',
    ],
    [
      'Reading comprehension in blended courses',
      'الفهم القرائي في المقررات المدمجة',
    ],
    [
      'Student engagement with open educational resources',
      'تفاعل الطلبة مع الموارد التعليمية المفتوحة',
    ],
    ['Assessment rubrics for group projects', 'محكات تقييم المشاريع الجماعية'],
  ],
  agrj: [
    [
      'Soil moisture monitoring in olive orchards',
      'رصد رطوبة التربة في بساتين الزيتون',
    ],
    [
      'Water use efficiency in rainfed barley',
      'كفاءة استخدام المياه في الشعير البعلي',
    ],
    ['Postharvest quality of table grapes', 'جودة عنب المائدة بعد الحصاد'],
    [
      'Compost application in greenhouse vegetables',
      'استخدام السماد العضوي في خضروات البيوت المحمية',
    ],
  ],
  medj: [
    [
      'Accessibility of hospital patient-information leaflets',
      'إتاحة نشرات المعلومات للمرضى في المستشفيات',
    ],
    [
      'Appointment scheduling in outpatient clinics',
      'جدولة المواعيد في العيادات الخارجية',
    ],
    [
      'Reporting quality in rehabilitation literature',
      'جودة الإبلاغ في أدبيات التأهيل',
    ],
    [
      'Continuity of care in discharge documentation',
      'استمرارية الرعاية في وثائق الخروج من المستشفى',
    ],
  ],
  lawj: [
    [
      'Personal data safeguards in electronic contracts',
      'ضمانات حماية البيانات في العقود الإلكترونية',
    ],
    [
      'Reasoned decisions in administrative proceedings',
      'تسبيب القرارات في الإجراءات الإدارية',
    ],
    [
      'Cross-border recognition of arbitration awards',
      'الاعتراف العابر للحدود بأحكام التحكيم',
    ],
    [
      'Consumer remedies in distance sales',
      'سبل انتصاف المستهلك في البيع عن بعد',
    ],
  ],
  engj: [
    [
      'Thermal performance of passive building designs',
      'الأداء الحراري للتصاميم المعمارية السلبية',
    ],
    [
      'Energy monitoring in wireless sensor networks',
      'رصد الطاقة في شبكات الاستشعار اللاسلكية',
    ],
    [
      'Service reliability in urban bus networks',
      'موثوقية الخدمة في شبكات الحافلات الحضرية',
    ],
    [
      'Rainwater drainage in dense neighborhoods',
      'تصريف مياه الأمطار في الأحياء المكتظة',
    ],
  ],
};

const STUDY_DESIGNS = [
  {
    en: 'A comparative study',
    ar: 'دراسة مقارنة',
    keyword: 'comparative analysis',
    keywordAr: 'تحليل مقارن',
    method:
      'We compare three open datasets or collections using a common set of indicators and examine where the conclusions agree.',
    methodAr:
      'نقارن ثلاث مجموعات مفتوحة وفق مؤشرات موحدة، ونبحث أوجه الاتفاق في الاستنتاجات.',
    type: SubmissionArticleType.ORIGINAL_RESEARCH,
  },
  {
    en: 'A scoping review',
    ar: 'مراجعة استكشافية',
    keyword: 'literature review',
    keywordAr: 'مراجعة الأدبيات',
    method:
      'We map the available literature by study design and source, and identify questions with limited published evidence.',
    methodAr:
      'نصنّف الأدبيات المتاحة حسب تصميم الدراسة ومصدرها، ونحدد الأسئلة التي تندر الأدلة المنشورة بشأنها.',
    type: SubmissionArticleType.REVIEW_ARTICLE,
  },
  {
    en: 'A reproducibility study',
    ar: 'دراسة في قابلية التكرار',
    keyword: 'reproducibility',
    keywordAr: 'قابلية التكرار',
    method:
      'We repeat a published analysis using its documented criteria and record which choices account for discrepancies.',
    methodAr:
      'نعيد تحليلاً منشوراً وفق معاييره الموثقة، ونبين اختيارات التحليل التي تفسّر الفروق في النتائج.',
    type: SubmissionArticleType.ORIGINAL_RESEARCH,
  },
  {
    en: 'A methodological note',
    ar: 'مذكرة منهجية',
    keyword: 'research methods',
    keywordAr: 'مناهج البحث',
    method:
      'We define a compact set of reporting criteria and illustrate their use with examples from public records.',
    methodAr:
      'نحدد مجموعة موجزة من معايير الإبلاغ، ونوضح تطبيقها بأمثلة مستمدة من سجلات متاحة للعموم.',
    type: SubmissionArticleType.SHORT_COMMUNICATION,
  },
  {
    en: 'A regional case study',
    ar: 'دراسة حالة إقليمية',
    keyword: 'case study',
    keywordAr: 'دراسة الحالة',
    method:
      'We trace a regional example through publicly available records and explain the limits of generalizing from a single case.',
    methodAr:
      'نتتبّع مثالاً إقليمياً في السجلات المتاحة للعموم، ونناقش حدود تعميم النتائج من حالة واحدة.',
    type: SubmissionArticleType.CASE_REPORT,
  },
  {
    en: 'Evidence gaps and future directions',
    ar: 'الفجوات البحثية والاتجاهات المستقبلية',
    keyword: 'evidence gaps',
    keywordAr: 'الفجوات البحثية',
    method:
      'We compare published definitions and outline the data needed to answer the remaining questions.',
    methodAr:
      'نقارن التعريفات المنشورة ونحدد البيانات اللازمة للإجابة عن الأسئلة التي ما زالت مفتوحة.',
    type: SubmissionArticleType.REVIEW_ARTICLE,
  },
];

export function catalogTopics(slug: string) {
  const topics = TOPICS[slug];
  if (!topics) throw new Error(`Seed: catalog topics missing for ${slug}`);
  return topics;
}

export function catalogManuscript(slug: string, index: number) {
  const topics = catalogTopics(slug);
  const [topic, topicAr] = topics[index % topics.length];
  const design = STUDY_DESIGNS[Math.floor(index / topics.length)];
  return {
    title: `${CATALOG_SAMPLE_PREFIX} ${topic}: ${design.en}`,
    titleAr: `${topicAr}: ${design.ar}`,
    abstract: `This paper examines the available evidence on ${topic.toLowerCase()}. ${design.method}`,
    abstractAr: `يتناول هذا البحث الأدلة المتاحة بشأن ${topicAr}. ${design.methodAr}`,
    keywords: `${topic}, ${design.keyword}, open data`,
    keywordsAr: `${topicAr}, ${design.keywordAr}, بيانات مفتوحة`,
    articleType: design.type,
  };
}
