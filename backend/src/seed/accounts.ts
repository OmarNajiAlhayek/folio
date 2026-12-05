import type { RequestUser } from '../common/types/request-user';
import type { User } from '../entities/user.entity';
import { JOURNAL_CATALOG } from '../journals/journal-catalog';
import {
  ensureExclusiveJournalMembership,
  SEEDED_EDITOR_PASSWORD,
  SEEDED_MANAGER_PASSWORD,
  SEEDED_SECTION_EDITOR_PASSWORD,
  seededEditorEmail,
  seededManagerEmail,
  seededSectionEditorEmail,
  type SeededPress,
} from '../journals/seed-journals';
import { ROLE_SLUGS } from '../rbac/permission-slugs';
import { orcidCheckCharacter } from '../auth/orcid-id.util';
import { hashPassword, isArgon2idHash } from '../auth/password-hash.util';
import type { SeedContext } from './context';

export const SAMPLE_AUTHOR = {
  email: 'author@folio.dev',
  displayName: 'ريم سامر الخطيب',
  affiliation: 'مركز الدراسات والبحوث الاستراتيجية، جامعة دمشق',
};

const EDITORIAL_OFFICE = 'مديرية النشر العلمي، جامعة دمشق';

const JOURNAL_STAFF: Record<
  string,
  { editor: string; sectionEditor: string; manager: string }
> = {
  artsj: {
    editor: 'ليلى ناصر الحلبي',
    sectionEditor: 'مازن فؤاد العطار',
    manager: 'هبة سمير الخولي',
  },
  hisj: {
    editor: 'عمر عادل الدروبي',
    sectionEditor: 'سلمى كمال الشامي',
    manager: 'باسل نزار العظم',
  },
  basj: {
    editor: 'نادية مروان زيدان',
    sectionEditor: 'سامر هشام الرفاعي',
    manager: 'ربى طارق السيد',
  },
  econj: {
    editor: 'فادي نبيل الحمصي',
    sectionEditor: 'ديما فارس اليوسف',
    manager: 'مها أسعد النجار',
  },
  eduj: {
    editor: 'هالة رياض المصري',
    sectionEditor: 'يزن غسان عوض',
    manager: 'رنا فواز الصالح',
  },
  agrj: {
    editor: 'خالد جمال الحسن',
    sectionEditor: 'صفاء وليد إسماعيل',
    manager: 'رامي نبيه حداد',
  },
  medj: {
    editor: 'سوسن محمود العبد الله',
    sectionEditor: 'كريم عدنان شحادة',
    manager: 'ميس هاني فرحات',
  },
  lawj: {
    editor: 'نزار سليم الكيالي',
    sectionEditor: 'أمل ياسر المقداد',
    manager: 'عماد رفيق الأتاسي',
  },
  engj: {
    editor: 'ميساء حسن نعمان',
    sectionEditor: 'أنس إبراهيم دياب',
    manager: 'لينا أكرم قاسم',
  },
};

export type SeededJournalStaff = {
  editorReqBySlug: Map<string, RequestUser>;
  sectionEditorBySlug: Map<string, User>;
};

/** Editor-in-chief request users the demo manuscripts are filed under. */
export type SeedEditorRequests = {
  econj: RequestUser;
  eduj: RequestUser;
  lawj: RequestUser;
  engj: RequestUser;
  medj: RequestUser;
};

export type SeededCoreAccounts = {
  author: User;
  /** First reviewer. Demo assignments stay on this account. */
  reviewer: User;
  reviewers: User[];
  copyeditor: User;
  authorReq: RequestUser;
  copyeditorReq: RequestUser;
};

export async function toRequestUser(
  usersService: SeedContext['usersService'],
  rbacService: SeedContext['rbacService'],
  userId: string,
): Promise<RequestUser> {
  const user = await usersService.findById(userId);
  if (!user) {
    throw new Error(`User not found: ${userId}`);
  }
  const { roleSlugs, permissionSlugs } =
    await rbacService.getEffectiveForUser(userId);
  return {
    sub: userId,
    email: user.email,
    roleSlugs,
    permissionSlugs,
  };
}

export async function ensureUser(
  usersService: SeedContext['usersService'],
  rbacService: SeedContext['rbacService'],
  def: {
    email: string;
    password: string;
    displayName: string;
    legacyDisplayName?: string;
    roleSlugs: string[];
    profile?: {
      affiliation?: string | null;
      orcid?: string | null;
      reviewKeywords?: string | null;
      willingToReview?: boolean;
    };
  },
): Promise<User> {
  let user = await usersService.findByEmail(def.email);
  if (!user) {
    const passwordHash = await hashPassword(def.password);
    user = await usersService.create(
      {
        email: def.email,
        passwordHash,
        displayName: def.displayName,
        affiliation: def.profile?.affiliation ?? null,
        orcid: def.profile?.orcid ?? null,
        reviewKeywords: def.profile?.reviewKeywords ?? null,
        willingToReview: def.profile?.willingToReview ?? false,
      },
      def.roleSlugs,
    );
  } else {
    if (user.passwordHash && !isArgon2idHash(user.passwordHash)) {
      const passwordHash = await hashPassword(def.password);
      if (
        await usersService.updatePasswordHash(
          user.id,
          passwordHash,
          user.passwordHash,
        )
      ) {
        user.passwordHash = passwordHash;
      }
    }
    if (def.profile) {
      await usersService.patchResearcherProfile(user.id, def.profile);
    }
    if (user.displayName === def.legacyDisplayName) {
      await usersService.patchMyResearcherProfile(user.id, {
        displayName: def.displayName,
      });
      user.displayName = def.displayName;
    }
    await rbacService.assignSeedRoles(user.id, def.roleSlugs);
  }
  if (!user.preferredLocale) {
    await usersService.patchResearcherProfile(user.id, {
      preferredLocale: 'ar',
    });
  }
  await usersService.markEmailVerified(user.id);
  return user;
}

export function devOrcid(serial: number): string {
  const fifteen = String(serial).padStart(15, '0');
  const raw = `${fifteen}${orcidCheckCharacter(fifteen)}`;
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12)}`;
}

/**
 * One editor-in-chief and one section editor per catalog journal.
 * `editor@folio.dev` stays the econj chief so existing logins still work.
 * Membership is exclusive: a re-seed drops any extra journals that user held.
 */
export async function seedJournalEditors(options: {
  ctx: SeedContext;
  press: SeededPress;
}): Promise<SeededJournalStaff> {
  const { ctx, press } = options;
  const { dataSource, usersService, rbacService } = ctx;
  const editorReqBySlug = new Map<string, RequestUser>();
  const sectionEditorBySlug = new Map<string, User>();
  let orcidSerial = 6;

  for (const entry of JOURNAL_CATALOG) {
    const journal = press.journalsBySlug.get(entry.slug);
    if (!journal) {
      throw new Error(`Seed: no journal row for slug "${entry.slug}"`);
    }
    const isPressEditor = entry.slug === 'econj';
    const editor = await ensureUser(usersService, rbacService, {
      email: seededEditorEmail(entry.slug),
      password: SEEDED_EDITOR_PASSWORD,
      displayName: JOURNAL_STAFF[entry.slug].editor,
      legacyDisplayName: isPressEditor ? 'C. Editor' : `Editor, ${entry.slug}`,
      roleSlugs: [ROLE_SLUGS.EDITOR],
      profile: {
        affiliation: entry.titleAr,
        orcid: isPressEditor ? '0000-0000-0000-0036' : devOrcid(orcidSerial++),
        reviewKeywords: null,
        willingToReview: false,
      },
    });
    await ensureExclusiveJournalMembership(
      dataSource,
      journal,
      editor.id,
      ROLE_SLUGS.EDITOR,
    );
    editorReqBySlug.set(
      entry.slug,
      await toRequestUser(usersService, rbacService, editor.id),
    );

    const sectionEditor = await ensureUser(usersService, rbacService, {
      email: seededSectionEditorEmail(entry.slug),
      password: SEEDED_SECTION_EDITOR_PASSWORD,
      displayName: JOURNAL_STAFF[entry.slug].sectionEditor,
      legacyDisplayName: `Section editor, ${entry.slug}`,
      roleSlugs: [ROLE_SLUGS.SECTION_EDITOR],
      profile: {
        affiliation: entry.titleAr,
        orcid: devOrcid(orcidSerial++),
        willingToReview: false,
      },
    });
    await ensureExclusiveJournalMembership(
      dataSource,
      journal,
      sectionEditor.id,
      ROLE_SLUGS.SECTION_EDITOR,
    );
    sectionEditorBySlug.set(entry.slug, sectionEditor);
  }

  return { editorReqBySlug, sectionEditorBySlug };
}

/**
 * One journal manager per catalog journal. `manager@folio.local` stays the
 * economics manager so the existing login still works. The seat is a
 * membership, not a press-wide view.
 */
export async function seedJournalManagers(options: {
  ctx: SeedContext;
  press: SeededPress;
}): Promise<void> {
  const { ctx, press } = options;
  const { dataSource, usersService, rbacService } = ctx;
  for (const [index, email] of [
    'system@folio.local',
    'reserve@folio.local',
  ].entries()) {
    await ensureUser(usersService, rbacService, {
      email,
      displayName: index === 0 ? 'طارق عادل خليل' : 'نور إياد منصور',
      legacyDisplayName:
        index === 0 ? 'System administrator' : 'Reserve administrator',
      password: SEEDED_MANAGER_PASSWORD,
      roleSlugs: [ROLE_SLUGS.SYSTEM_MANAGER],
      profile: {
        affiliation: 'مديرية تقانة المعلومات، جامعة دمشق',
        orcid: devOrcid(9000 + index),
        willingToReview: false,
      },
    });
  }
  let orcidSerial = 200;
  for (const entry of JOURNAL_CATALOG) {
    const journal = press.journalsBySlug.get(entry.slug);
    if (!journal) {
      throw new Error(`Seed: no journal row for slug "${entry.slug}"`);
    }
    const isPressManager = entry.slug === 'econj';
    const manager = await ensureUser(usersService, rbacService, {
      email: seededManagerEmail(entry.slug),
      password: SEEDED_MANAGER_PASSWORD,
      displayName: JOURNAL_STAFF[entry.slug].manager,
      legacyDisplayName: isPressManager
        ? 'M. Journal Manager'
        : `Manager, ${entry.slug}`,
      roleSlugs: [ROLE_SLUGS.JOURNAL_MANAGER],
      profile: {
        affiliation: entry.titleAr,
        orcid: isPressManager ? '0000-0000-0000-0028' : devOrcid(orcidSerial++),
        willingToReview: false,
      },
    });
    await ensureExclusiveJournalMembership(
      dataSource,
      journal,
      manager.id,
      ROLE_SLUGS.JOURNAL_MANAGER,
    );
  }
}

/** Looks up the five chiefs the demo manuscripts are acted on by, in seed order. */
export function requireSeedEditors(
  journalStaff: SeededJournalStaff,
): SeedEditorRequests {
  const editorReqForSlug = (slug: string): RequestUser => {
    const req = journalStaff.editorReqBySlug.get(slug);
    if (!req) {
      throw new Error(`Seed: no editor-in-chief for ${slug}`);
    }
    return req;
  };
  return {
    econj: editorReqForSlug('econj'),
    eduj: editorReqForSlug('eduj'),
    lawj: editorReqForSlug('lawj'),
    engj: editorReqForSlug('engj'),
    medj: editorReqForSlug('medj'),
  };
}

export async function seedCoreAccounts(
  ctx: SeedContext,
): Promise<SeededCoreAccounts> {
  const { usersService, rbacService } = ctx;

  // Every account needs an ORCID iD, or the app holds it at /complete-profile.
  // These are deliberately synthetic — below any range ORCID issues — but
  // carry valid check digits.
  const author = await ensureUser(usersService, rbacService, {
    email: SAMPLE_AUTHOR.email,
    password: 'Author123!',
    displayName: SAMPLE_AUTHOR.displayName,
    legacyDisplayName: 'A. Researcher',
    roleSlugs: [ROLE_SLUGS.AUTHOR],
    profile: {
      affiliation: SAMPLE_AUTHOR.affiliation,
      orcid: '0000-0000-0000-001X',
      reviewKeywords: 'مناهج البحث، تحليل البيانات، الاتصال العلمي',
      willingToReview: false,
    },
  });
  const reviewer = await ensureUser(usersService, rbacService, {
    email: 'reviewer@folio.dev',
    password: 'Reviewer123!',
    displayName: 'يوسف ماجد النعيمي',
    legacyDisplayName: 'R. Reviewer',
    roleSlugs: [ROLE_SLUGS.REVIEWER],
    profile: {
      affiliation: 'كلية الاقتصاد، جامعة حلب',
      orcid: '0000-0000-0000-0044',
      reviewKeywords:
        'الوصول المفتوح، النشر الرقمي، اقتصاد المعرفة، التحكيم العلمي',
      willingToReview: true,
    },
  });
  // Serials 100+ stay clear of the per-journal editor ORCIDs, which start at 6.
  const reviewer2 = await ensureUser(usersService, rbacService, {
    email: 'reviewer2@folio.dev',
    password: 'Reviewer123!',
    displayName: 'سحر منذر بركات',
    legacyDisplayName: 'S. Reviewer',
    roleSlugs: [ROLE_SLUGS.REVIEWER],
    profile: {
      affiliation: 'كلية التربية، جامعة اللاذقية',
      orcid: devOrcid(100),
      reviewKeywords:
        'التقويم التكويني، التغذية الراجعة، التعليم العالي، أخلاقيات البحث، خصوصية بيانات الطلاب',
      willingToReview: true,
    },
  });
  const reviewer3 = await ensureUser(usersService, rbacService, {
    email: 'reviewer3@folio.dev',
    password: 'Reviewer123!',
    displayName: 'بشرى وليد الموصلي',
    legacyDisplayName: 'L. Reviewer',
    roleSlugs: [ROLE_SLUGS.REVIEWER],
    profile: {
      affiliation: 'كلية الحقوق، جامعة دمشق',
      orcid: devOrcid(101),
      reviewKeywords:
        'حماية البيانات الشخصية، القانون المقارن، الامتثال، أخلاقيات البحث',
      willingToReview: true,
    },
  });
  const reviewers = [reviewer, reviewer2, reviewer3];
  const journalSlugs = [
    'artsj',
    'hisj',
    'basj',
    'econj',
    'eduj',
    'agrj',
    'medj',
    'lawj',
    'engj',
  ];
  let orcidOffset = 3000;
  for (const slug of journalSlugs) {
    for (let i = 1; i <= 3; i += 1) {
      const jrReviewer = await ensureUser(usersService, rbacService, {
        email: `reviewer${i}.${slug}@folio.dev`,
        password: 'Reviewer123!',
        displayName: `محكّم ${i} (${slug})`,
        legacyDisplayName: `Reviewer ${i} (${slug})`,
        roleSlugs: [ROLE_SLUGS.REVIEWER],
        profile: {
          affiliation: 'جامعة دمشق',
          orcid: devOrcid(orcidOffset++),
          willingToReview: true,
        },
      });
      reviewers.push(jrReviewer);
    }
  }
  const copyeditor = await ensureUser(usersService, rbacService, {
    email: 'copyeditor@folio.local',
    password: 'Copyeditor123!',
    displayName: 'نسرين أنور الهاشم',
    legacyDisplayName: 'P. Copyeditor',
    roleSlugs: [ROLE_SLUGS.COPYEDITOR],
    profile: {
      affiliation: EDITORIAL_OFFICE,
      orcid: '0000-0000-0000-0052',
    },
  });

  const authorReq = await toRequestUser(usersService, rbacService, author.id);
  const copyeditorReq = await toRequestUser(
    usersService,
    rbacService,
    copyeditor.id,
  );

  return {
    author,
    reviewer,
    reviewers,
    copyeditor,
    authorReq,
    copyeditorReq,
  };
}
