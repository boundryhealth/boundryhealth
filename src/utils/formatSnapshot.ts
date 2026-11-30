import type { RoleFamily } from '../types/lifeScience';

export function formatGmtDateTime(iso?: string): string {
  if (!iso) return 'Pending sync';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Pending sync';
  const datePart = parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'GMT',
  });
  const timePart = parsed.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'GMT',
  });
  return `${datePart}, ${timePart} GMT`;
}

export function formatLongGmtDate(iso?: string): string {
  if (!iso) return 'latest snapshot';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'latest snapshot';
  return parsed.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'GMT',
  });
}

export const ROLE_FAMILY_SLUGS: Record<RoleFamily, string> = {
  'Bioinformatics & AI': 'bioinformatics-ai',
  'Bioprocess & CGT': 'bioprocess-cgt',
  'Clinical Trials & Ops': 'clinical-trials-ops',
  'Regulatory & QA': 'regulatory-qa',
  'Med Chem & DMPK': 'med-chem-dmpk',
  'Medical Affairs & HEOR': 'medical-affairs-heor',
  'MedTech & Diagnostics': 'medtech-diagnostics',
};

export const SLUG_TO_ROLE_FAMILY: Record<string, RoleFamily> = Object.fromEntries(
  Object.entries(ROLE_FAMILY_SLUGS).map(([rf, slug]) => [slug, rf as RoleFamily])
) as Record<string, RoleFamily>;

export interface SalaryBracketDef {
  slug: string;
  label: string;
  shortLabel: string;
  minGbp: number;
  maxGbp: number | null;
  minExclusive?: boolean;
  maxExclusive?: boolean;
}

export const SALARY_BRACKETS: SalaryBracketDef[] = [
  {
    slug: 'entry-level-under-35k',
    label: 'UK Life Science Jobs Under £35,000',
    shortLabel: 'Under £35,000',
    minGbp: 0,
    maxGbp: 35000,
    maxExclusive: true,
  },
  {
    slug: 'mid-35k-to-55k',
    label: 'UK Life Science Jobs £35,000 to £55,000',
    shortLabel: '£35,000 – £55,000',
    minGbp: 35000,
    maxGbp: 55000,
  },
  {
    slug: 'senior-55k-plus',
    label: 'UK Life Science Jobs £55,000+',
    shortLabel: '£55,000+',
    minGbp: 55000,
    maxGbp: null,
    minExclusive: true,
  },
];

export function matchesSalaryBracket(
  salaryMin: number | null | undefined,
  salaryMax: number | null | undefined,
  bracket: SalaryBracketDef
): boolean {
  if (!isAnnualSalaryGbp(salaryMin, salaryMax)) return false;
  const mid = ((salaryMin as number) + (salaryMax as number)) / 2;
  if (bracket.minExclusive ? mid <= bracket.minGbp : mid < bracket.minGbp) return false;
  if (bracket.maxGbp !== null) {
    if (bracket.maxExclusive ? mid >= bracket.maxGbp : mid > bracket.maxGbp) return false;
  }
  return true;
}

export const MIN_ANNUAL_SALARY_GBP = 18000;
export const MAX_ANNUAL_SALARY_GBP = 350000;

export function isAnnualSalaryGbp(min?: number | null, max?: number | null): boolean {
  if (typeof min !== 'number' || typeof max !== 'number') return false;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return false;
  return min >= MIN_ANNUAL_SALARY_GBP && max <= MAX_ANNUAL_SALARY_GBP && max >= min;
}

export function formatAnnualSalaryRangeGbp(min?: number | null, max?: number | null): string {
  if (!isAnnualSalaryGbp(min, max)) return 'Undisclosed';
  const lo = Math.round(min as number);
  const hi = Math.round(max as number);
  if (lo === hi) return `£${lo.toLocaleString('en-GB')}`;
  return `£${lo.toLocaleString('en-GB')}–£${hi.toLocaleString('en-GB')}`;
}

