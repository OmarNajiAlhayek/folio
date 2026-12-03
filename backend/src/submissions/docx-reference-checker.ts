import type { CitationStyle } from '../manuscript-styles/citation-style';
import type { DocxFormatViolation } from './docx-format-checker';

export interface ReferenceParagraph {
  text: string;
  citationText: string;
  number?: number;
}

const REFERENCE_HEADING =
  /^(?:references|bibliography|works cited|قائمة (?:المصادر و)?المراجع|قائمة المصادر|المصادر والمراجع|المراجع والمصادر|المراجع|المصادر)\s*[:：.]?$/iu;
const END_HEADING =
  /^(?:appendix|appendices|supplementary (?:material|materials)|acknowledg(?:e)?ments?|الملاحق|ملحق|شكر وتقدير)(?:$|[\s:.：])/iu;
const YEAR = String.raw`(?:(?:1[5-9]|20|21)\d{2}[a-z\p{Script=Arabic}]?|n\.?\s*d\.?|د\.?\s*ت\.?)`;
const AUTHOR = String.raw`[\p{L}\p{M}][\p{L}\p{M}'’\-]*`;
const NARRATIVE_CITATION = new RegExp(
  String.raw`(${AUTHOR})(?:\s+(?:et\s+al\.?|و\s*آخرون))?\s*\(\s*(${YEAR})(?=[\s,،;)])[^()]*\)`,
  'giu',
);
const PARENTHETICAL_CITATION = new RegExp(
  String.raw`^(\p{L}[^,،]*?)[,،]\s*(${YEAR})(?=$|[\s,،])`,
  'iu',
);
const REFERENCE_YEAR = new RegExp(String.raw`\(\s*(${YEAR})\s*\)`, 'iu');
const NUMBER_GROUP =
  /\[\s*(\d{1,4}(?:\s*[-–—]\s*\d{1,4})?(?:\s*[,،;؛]\s*\d{1,4}(?:\s*[-–—]\s*\d{1,4})?)*)\s*\]/gu;
const MAX_RANGE_WIDTH = 100;

function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) =>
      String(digit.charCodeAt(0) & 15),
    )
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim();
}

type ApaEntry = { author: string; year: string };

function apaEntry(authorText: string, year: string): ApaEntry | undefined {
  const author = authorText
    .split(/[,،&]|\s+(?:and|و)\s+|\s+و(?=\p{L})|\s+et\s+al\.?$/iu)[0]
    .normalize('NFKD')
    .replace(/\p{M}|ـ/gu, '')
    .replace(/[’']/gu, '')
    .trim()
    .toLowerCase();
  return author
    ? { author, year: year.toLowerCase().replace(/[.\s]/g, '') }
    : undefined;
}

function findApaCitations(text: string): ApaEntry[] {
  const citations: ApaEntry[] = [];
  for (const match of text.matchAll(/\(([^()\n]+)\)/gu)) {
    for (const item of match[1].split(/[;؛]/u)) {
      const citation = PARENTHETICAL_CITATION.exec(
        item.trim().replace(/^(?:see|cf\.|انظر)\s+/iu, ''),
      );
      const entry = citation && apaEntry(citation[1], citation[2]);
      if (entry) citations.push(entry);
    }
  }
  for (const match of text.matchAll(NARRATIVE_CITATION)) {
    const entry = apaEntry(match[1], match[2]);
    if (entry) citations.push(entry);
  }
  return citations;
}

function apaReference(text: string): ApaEntry | undefined {
  const match = REFERENCE_YEAR.exec(text);
  if (!match || match.index === 0) return undefined;
  const author = text
    .slice(0, match.index)
    .replace(/[.\s]+$/u, '')
    .trim();
  return apaEntry(author, match[1]);
}

function vancouverCitations(text: string) {
  const unique = new Set<number>();
  const unusualRanges = new Set<string>();
  let groups = 0;
  for (const match of text.matchAll(NUMBER_GROUP)) {
    // A standalone year in brackets provides weak evidence of a citation.
    if (/^(?:1[5-9]|20|21)\d\d$/u.test(match[1])) continue;
    groups++;
    for (const part of match[1].split(/[,،;؛]/u)) {
      const [first, last = first] = part
        .trim()
        .split(/\s*[-–—]\s*/u)
        .map(Number);
      if (last < first || last - first > MAX_RANGE_WIDTH) {
        unusualRanges.add(part.trim());
        continue;
      }
      for (let number = first; number <= last; number++) unique.add(number);
    }
  }
  return { numbers: [...unique], unusualRanges: [...unusualRanges], groups };
}

function label(values: (string | number)[]): string {
  const sample = values.slice(0, 5).join(', ');
  return values.length > 5 ? `${sample} (+${values.length - 5})` : sample;
}

export function checkDocxReferences(
  paragraphs: ReferenceParagraph[],
  style: CitationStyle,
): DocxFormatViolation[] {
  const warnings: DocxFormatViolation[] = [];
  const warn = (
    code: string,
    message: string,
    messageAr: string,
    expected: string,
    found = '',
  ) =>
    warnings.push({
      code,
      message,
      messageAr,
      expected,
      found,
      severity: 'warning',
    });

  const start = paragraphs.findIndex((p) =>
    REFERENCE_HEADING.test(normalizeText(p.text)),
  );
  const body = paragraphs.slice(0, start < 0 ? undefined : start);
  const text = body.map((p) => normalizeText(p.citationText)).join('\n');
  const apa = findApaCitations(text);
  const vancouver = vancouverCitations(text);
  const preferred = style === 'apa' ? apa.length : vancouver.groups;
  const alternate = style === 'apa' ? vancouver.groups : apa.length;
  if (preferred + alternate >= 3 && alternate > preferred * 1.5) {
    const expected = style === 'apa' ? 'APA (Author, Year)' : 'Vancouver [1]';
    const found = style === 'apa' ? 'Vancouver [1]' : 'APA (Author, Year)';
    warn(
      'CITATION_STYLE',
      `Detected ${found} citations. This journal requires ${expected}.`,
      `تم رصد استشهادات بنمط ${found}، والمجلة تتطلب ${expected}.`,
      expected,
      found,
    );
  }

  const references: ReferenceParagraph[] = [];
  for (const paragraph of start < 0 ? [] : paragraphs.slice(start + 1)) {
    const value = normalizeText(paragraph.text);
    if (END_HEADING.test(value)) break;
    if (value) references.push({ ...paragraph, text: value });
  }
  if (references.length === 0) {
    if (apa.length || vancouver.groups) {
      warn(
        'REFERENCE_LIST_MISSING',
        'Citations were detected, but a reference list was not found or was empty.',
        'رُصدت استشهادات في النص، وتعذّر العثور على قائمة مراجع أو كانت القائمة فارغة.',
        'References',
      );
    }
    return warnings;
  }

  const reportMatch = (
    missing: (string | number)[],
    uncited: (string | number)[],
    duplicates: (string | number)[],
  ) => {
    if (missing.length) {
      warn(
        'CITATION_UNMATCHED',
        `Citations without a matching reference: ${label(missing)}.`,
        `استشهادات لم يُعثر على مرجع مطابق لها: ${label(missing)}.`,
        style,
      );
    }
    if (uncited.length) {
      warn(
        'REFERENCE_UNCITED',
        `References without a detected citation: ${label(uncited)}.`,
        `مراجع لم يُرصد استشهاد بها في النص: ${label(uncited)}.`,
        style,
      );
    }
    if (duplicates.length) {
      warn(
        'REFERENCE_DUPLICATE',
        `Duplicate reference identifiers: ${label(duplicates)}.`,
        `معرّفات مراجع مكرّرة: ${label(duplicates)}.`,
        style,
      );
    }
  };

  if (style === 'apa') {
    const key = (entry: ApaEntry) => `${entry.author}, ${entry.year}`;
    const entries = new Set<string>();
    const duplicates = new Set<string>();
    const shortNames = new Map<string, string | null>();
    const listedAuthors: string[] = [];
    for (const { text: reference } of references) {
      const entry = apaReference(reference);
      if (!entry) continue;
      const id = key(entry);
      if (entries.has(id)) duplicates.add(id);
      entries.add(id);
      listedAuthors.push(entry.author);
      const shortName = entry.author.split(/\s+/u).at(-1);
      if (shortName && shortName !== entry.author) {
        const shortKey = key({ author: shortName, year: entry.year });
        const existing = shortNames.get(shortKey);
        shortNames.set(
          shortKey,
          existing === undefined || existing === id ? id : null,
        );
      }
    }
    if (apa.length && entries.size === 0) {
      warn(
        'REFERENCE_FORMAT_UNRECOGNIZED',
        'The reference list could not be matched by author and year. Review the reference entries.',
        'تعذّرت مطابقة قائمة المراجع بحسب المؤلف والسنة. راجع بنود القائمة.',
        'APA (Author, Year)',
      );
      return warnings;
    }
    const cited = new Set<string>();
    const missing = new Set<string>();
    for (const citation of apa) {
      const id = key(citation);
      if (entries.has(id)) {
        cited.add(id);
      } else {
        // Narrative citations often show only the last word of a multiword surname.
        const match = shortNames.get(id);
        if (match) cited.add(match);
        else missing.add(id);
      }
    }
    reportMatch(
      [...missing],
      apa.length ? [...entries].filter((id) => !cited.has(id)) : [],
      [...duplicates],
    );
    const arabicAuthor = (author: string) => /\p{Script=Arabic}/u.test(author);
    const arabic = new Intl.Collator('ar', { sensitivity: 'base' });
    const latin = new Intl.Collator('en', { sensitivity: 'base' });
    const outOfOrder = listedAuthors.filter((author, index) => {
      if (index === 0) return false;
      const previous = listedAuthors[index - 1];
      if (arabicAuthor(previous) !== arabicAuthor(author))
        return arabicAuthor(author);
      return (
        (arabicAuthor(author) ? arabic : latin).compare(previous, author) > 0
      );
    });
    if (outOfOrder.length) {
      warn(
        'REFERENCE_ORDER',
        `Check the alphabetical order of APA references around: ${label(outOfOrder)}. List Arabic references first.`,
        `راجع الترتيب الأبجدي لمراجع APA عند: ${label(outOfOrder)}. ضع المراجع العربية أولاً.`,
        'APA',
      );
    }
    return warnings;
  }

  const numberedEntries = new Set<number>();
  const listOrder: number[] = [];
  const duplicates = new Set<number>();
  for (const reference of references) {
    const explicit = /^(?:\[(\d+)\]|\((\d+)\)|(\d+)[.)])(?:\s|$)/u.exec(
      reference.text,
    );
    // Word keeps automatically numbered labels in paragraph properties.
    const number = explicit
      ? Number(explicit[1] ?? explicit[2] ?? explicit[3])
      : reference.number;
    if (number === undefined) continue;
    listOrder.push(number);
    if (numberedEntries.has(number)) duplicates.add(number);
    numberedEntries.add(number);
  }
  if (!numberedEntries.size && vancouver.groups) {
    warn(
      'REFERENCE_NUMBERING_MISSING',
      'Reference numbers could not be read from the list.',
      'تعذّر قراءة أرقام المراجع من القائمة.',
      'Vancouver [1]',
    );
  } else {
    const cited = new Set(vancouver.numbers);
    reportMatch(
      vancouver.numbers.filter((number) => !numberedEntries.has(number)),
      vancouver.groups
        ? [...numberedEntries].filter((number) => !cited.has(number))
        : [],
      [...duplicates],
    );
  }
  if (vancouver.numbers.some((number, index) => number !== index + 1)) {
    warn(
      'CITATION_ORDER',
      `Numbers in order of first citation: ${label(vancouver.numbers)}. Start at 1 and assign consecutive numbers.`,
      `الأرقام بحسب أول ورود: ${label(vancouver.numbers)}. ابدأ بالرقم 1 ورقّم الاستشهادات بالتسلسل.`,
      '1, 2, 3, …',
    );
  }
  if (listOrder.some((number, index) => number !== index + 1)) {
    warn(
      'REFERENCE_ORDER',
      `Reference list numbers: ${label(listOrder)}. Number the entries consecutively from 1.`,
      `أرقام قائمة المراجع: ${label(listOrder)}. رقّم بنود القائمة بالتسلسل بدءاً من 1.`,
      '1, 2, 3, …',
    );
  }
  if (vancouver.unusualRanges.length) {
    warn(
      'CITATION_RANGE',
      `Review these citation ranges: ${label(vancouver.unusualRanges)}.`,
      `راجع نطاقات الاستشهادات التالية: ${label(vancouver.unusualRanges)}.`,
      'Vancouver [1–3]',
    );
  }
  return warnings;
}
