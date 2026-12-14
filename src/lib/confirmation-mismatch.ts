import type { Rows, RowSource } from "@/components/report/mismatch-row";
import {
  decimalToYearsAndMonths,
  formatDuration,
  formatDurationForMeta,
  formatDurationValue,
  hasExplicitYearsMonthsMeta,
  parseDurationInput,
  parseValidWholeInt,
  toDecimalYears,
} from "./duration";
import { periodNearAmount, samePayDifferentPeriod, toYearly } from "./payPeriod";

export interface ExtractedDocValue {
  value: number;
  source: RowSource;
  quote?: string;
  where?: string;
}

interface RawFact {
  key?: string;
  value?: unknown;
  document?: string;
  quote?: string | null;
  where?: string | null;
}

function normalizeDocSource(doc?: string, isUS?: boolean): RowSource {
  if (doc === "contract") return "contract";
  if (doc === "agreement") return "agreement";
  if (doc === "letter") return isUS ? "agreement" : "letter";
  return isUS ? "agreement" : "letter";
}

function parsePositiveNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v === "string") {
    const cleaned = v.replace(/[$,\s]|CAD|USD/gi, "");
    const n = Number(cleaned);
    return cleaned !== "" && Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

const CALENDAR_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function validIsoCalendar(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseCalendarDate(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const isoMatch = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return validIsoCalendar(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  const mdyText = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
  if (mdyText) {
    const mi = CALENDAR_MONTHS.indexOf(mdyText[1].slice(0, 3).toLowerCase());
    if (mi >= 0) {
      return validIsoCalendar(Number(mdyText[3]), mi + 1, Number(mdyText[2]));
    }
  }
  const dmyText = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/);
  if (dmyText) {
    const mi = CALENDAR_MONTHS.indexOf(dmyText[2].slice(0, 3).toLowerCase());
    if (mi >= 0) {
      return validIsoCalendar(Number(dmyText[3]), mi + 1, Number(dmyText[1]));
    }
  }
  const slash = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slash) {
    return validIsoCalendar(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  }
  return null;
}

export function calculateAgeOnDate(dobRaw: unknown, refDateRaw: unknown): number | null {
  const dobIso = parseCalendarDate(dobRaw);
  const refIso = parseCalendarDate(refDateRaw);
  if (!dobIso || !refIso) return null;
  const [dobY, dobM, dobD] = dobIso.split("-").map(Number);
  const [refY, refM, refD] = refIso.split("-").map(Number);
  if (!Number.isFinite(dobY) || !Number.isFinite(dobM) || !Number.isFinite(dobD)) return null;
  if (!Number.isFinite(refY) || !Number.isFinite(refM) || !Number.isFinite(refD)) return null;
  let age = refY - dobY;
  if (refM < dobM || (refM === dobM && refD < dobD)) {
    age -= 1;
  }
  return age >= 16 && age <= 100 ? age : null;
}

function parseExactAgeNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 16 && raw <= 100 ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{2,3}(?:\.\d+)?$/.test(trimmed)) {
    const n = parseFloat(trimmed);
    return Number.isFinite(n) && n >= 16 && n <= 100 ? n : null;
  }
  return parseAgeNumber(raw);
}

function parseAgeNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    const r = Math.round(raw);
    return Number.isFinite(r) && r >= 16 && r <= 100 ? r : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{2,3}$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return n >= 16 && n <= 100 ? n : null;
  }
  const m = trimmed.match(/\bage\s*(?:is|:|=)?\s*(\d{2})\b/i) || trimmed.match(/\b(\d{2})\s*(?:years?\s*old|yrs?\s*old|y\.?o\.?)\b/i) || trimmed.match(/^(\d{2})\b/);
  if (m) {
    const n = parseInt(m[1], 10);
    return n >= 16 && n <= 100 ? n : null;
  }
  return null;
}

const NON_ANNUAL_RE = /\b(per\s*hour|\/\s*h(?:ou)?r|hourly|per\s*week|\/\s*wk|weekly|per\s*month|\/\s*mo|monthly|bi-?weekly|semi-?monthly|per\s*day|daily)\b/i;
const ANNUAL_RE = /\b(per\s*year|per\s*annum|\/\s*y(?:ea)?r|a\s*year|annual(?:ly)?|base\s*salary|salary)\b/i;

function parseAnnualDollarAmount(raw: unknown, quote?: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    // Round 6 #2: a bare number takes the period written next to it in the quote ("$900 per week");
    // pay that already says yearly, or has no period, is never multiplied.
    const p = periodNearAmount(quote, raw);
    return p && p !== "year" ? toYearly(raw, p) : raw;
  }
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  if (NON_ANNUAL_RE.test(s) && !ANNUAL_RE.test(s)) return null;

  const matches = Array.from(s.matchAll(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k|thousand)?/gi));
  // Round 7 #5: with two figures ("$182,000 per annum ($3,500 per week)") the one written as yearly is the pay.
  if (matches.length > 1) {
    for (const mm of matches) {
      const v = Math.round(parseFloat(mm[1].replace(/,/g, "")) * (mm[2] ? 1000 : 1) * 100) / 100;
      if (Number.isFinite(v) && v > 0 && periodNearAmount(s, v) === "year") return v;
    }
  }
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    const base = parseFloat(last[1].replace(/,/g, ""));
    const mult = last[2] ? 1000 : 1;
    const val = Math.round(base * mult * 100) / 100;
    if (Number.isFinite(val) && val > 0) {
      if (!ANNUAL_RE.test(s) && val < 1000) return null;
      return val;
    }
  }
  const plain = s.match(/^\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\s*$/i);
  if (plain) {
    const val = parseFloat(plain[1].replace(/,/g, "")) * (plain[2] ? 1000 : 1);
    return Number.isFinite(val) && val >= 1000 ? val : null;
  }
  return null;
}

function docPriority(doc?: string): number {
  if (doc === "letter" || doc === "agreement") return 0;
  if (doc === "contract") return 1;
  return 2;
}

export function extractDocAge(facts: RawFact[] | undefined, isUS?: boolean, lastDayRaw?: unknown): ExtractedDocValue | null {
  if (!Array.isArray(facts) || facts.length === 0) return null;

  const refDate =
    lastDayRaw ??
    facts.find((f) => f.key === "last_day" && f.value != null && String(f.value).trim() !== "")?.value;
  if (refDate != null) {
    const dobFacts = facts
      .filter((f) => f.key === "date_of_birth" && f.value != null && String(f.value).trim() !== "")
      .sort((a, b) => docPriority(a.document) - docPriority(b.document));
    for (const f of dobFacts) {
      const derived = calculateAgeOnDate(f.value, refDate);
      if (derived !== null) {
        return {
          value: derived,
          source: normalizeDocSource(f.document, isUS),
          quote: f.quote || undefined,
          where: f.where || undefined,
        };
      }
    }
  }

  const direct = facts
    .filter((f) => (f.key === "age_stated" || f.key === "age") && f.value != null && String(f.value).trim() !== "")
    .sort((a, b) => docPriority(a.document) - docPriority(b.document));

  for (const f of direct) {
    const n = parseAgeNumber(f.value);
    if (n !== null) {
      return {
        value: n,
        source: normalizeDocSource(f.document, isUS),
        quote: f.quote || undefined,
        where: f.where || undefined,
      };
    }
  }

  const otherFacts = facts.filter((f) => f.key === "other");
  for (const f of otherFacts) {
    const text = [f.value, f.quote].filter(Boolean).map(String).join(" ");
    const m = text.match(/\bage\s*(?:is|:|=)?\s*(\d{2})\b|\(\s*age\s+(\d{2})\s*\)/i);
    if (m) {
      const n = parseInt(m[1] || m[2], 10);
      if (n >= 16 && n <= 100) {
        return {
          value: n,
          source: normalizeDocSource(f.document, isUS),
          quote: f.quote || undefined,
          where: f.where || undefined,
        };
      }
    }
  }

  return null;
}

export function extractDocAnnualPay(facts: RawFact[] | undefined, isUS?: boolean): ExtractedDocValue | null {
  if (!Array.isArray(facts) || facts.length === 0) return null;

  const keyRank = (k?: string): number => {
    if (k === "annual_pay" || k === "base_salary" || k === "salary" || k === "pay") return 0;
    if (k === "pay_rate") return 1;
    return 9;
  };

  const candidates = facts
    .filter((f) => keyRank(f.key) < 9 && f.value != null && String(f.value).trim() !== "")
    .sort((a, b) => {
      const kr = keyRank(a.key) - keyRank(b.key);
      if (kr !== 0) return kr;
      return docPriority(a.document) - docPriority(b.document);
    });

  for (const f of candidates) {
    const n = parseAnnualDollarAmount(f.value, f.quote);
    if (n !== null) {
      return {
        value: n,
        source: normalizeDocSource(f.document, isUS),
        quote: f.quote || undefined,
        where: f.where || undefined,
      };
    }
  }

  const otherFacts = facts.filter((f) => f.key === "other");
  for (const f of otherFacts) {
    const text = [f.value, f.quote].filter(Boolean).map(String).join(" ");
    const m = text.match(/(?:annual\s+(?:base\s+)?salary|base\s+salary)\s*(?:of|:)?\s*\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
    if (m) {
      const n = parseFloat(m[1].replace(/,/g, ""));
      if (Number.isFinite(n) && n >= 1000) {
        return {
          value: n,
          source: normalizeDocSource(f.document, isUS),
          quote: f.quote || undefined,
          where: f.where || undefined,
        };
      }
    }
  }

  return null;
}

export function buildMismatchRows(params: {
  answers?: Record<string, unknown> | null;
  data?: { age?: unknown; salary?: unknown } | null;
  facts?: RawFact[];
  checkRows?: Record<string, { status?: string | null; value?: unknown; user_value?: unknown; doc_value?: unknown }>;
  conflicts?: Array<{ key: string; document?: { value?: unknown; quote?: string | null; where?: string | null }; answers?: { value?: unknown } }>;
  isUS?: boolean;
}): Rows {
  const { answers, data, facts, checkRows, conflicts, isUS } = params;
  const rows: Rows = {};

  // 1. Age mismatch (skip if already resolved in checkRows)
  const ageResolved = Boolean(checkRows?.age?.status);
  if (!ageResolved) {
    const ageConflict = conflicts?.find((c) => c.key === "age");
    const lastDayCandidate =
      (checkRows?.last_day?.status
        ? (checkRows.last_day.value ?? checkRows.last_day.user_value ?? checkRows.last_day.doc_value)
        : undefined) ??
      checkRows?.last_day?.doc_value ??
      (Array.isArray(facts)
        ? facts.find((f) => f.key === "last_day" && f.value != null && String(f.value).trim() !== "")?.value
        : undefined) ??
      answers?.last_day;
    const typedAge = parseExactAgeNumber(answers?.age ?? data?.age ?? ageConflict?.answers?.value);
    const docAge = ageConflict?.document?.value != null
      ? (() => {
          const n = parseAgeNumber(ageConflict.document!.value);
          return n !== null
            ? {
                value: n,
                source: (isUS ? "agreement" : "letter") as RowSource,
                quote: ageConflict.document?.quote || undefined,
                where: ageConflict.document?.where || undefined,
              }
            : null;
        })()
      : extractDocAge(facts, isUS, lastDayCandidate);

    if (typedAge !== null && docAge !== null && Math.abs(typedAge - docAge.value) >= 1) {
      rows.age = {
        value: typedAge,
        source: docAge.source,
        user_value: typedAge,
        doc_value: docAge.value,
        quote: docAge.quote,
        where: docAge.where,
      };
    }
  }

  // 2. Annual pay mismatch (skip if already resolved in checkRows)
  const payResolved = Boolean(checkRows?.pay?.status || checkRows?.annual_pay?.status);
  if (!payResolved) {
    const payConflict = conflicts?.find((c) => c.key === "pay" || c.key === "annual_pay");
    const rawAnsPay =
      answers?.salary ??
      (typeof answers?.pay === "number" || typeof answers?.pay === "string" ? answers.pay : undefined) ??
      data?.salary ??
      payConflict?.answers?.value;
    const typedPay = parsePositiveNum(rawAnsPay);
    const docPay = payConflict?.document?.value != null
      ? (() => {
          const n = parsePositiveNum(payConflict.document!.value);
          return n !== null
            ? {
                value: n,
                source: (isUS ? "agreement" : "letter") as RowSource,
                quote: payConflict.document?.quote || undefined,
                where: payConflict.document?.where || undefined,
              }
            : null;
        })()
      : extractDocAnnualPay(facts, isUS);

    // Round 6 #2: a document figure ~52x / 26x / 12x / 2080x smaller than the typed yearly pay is the same
    // pay in a shorter period, not a mismatch. If the typed figure is the smaller one, the card still shows.
    if (typedPay !== null && docPay !== null && !(typedPay > docPay.value && samePayDifferentPeriod(typedPay, docPay.value))) {
      rows.annual_pay = {
        value: typedPay,
        source: docPay.source,
        user_value: typedPay,
        doc_value: docPay.value,
        quote: docPay.quote,
        where: docPay.where,
      };
    }
  }

  return rows;
}

export interface ExtractedDocYearsResult {
  docYears: number;
  docDisplay: string;
  userYears: number;
  userDisplay: string;
  startIso: string;
  endIso: string;
  source: RowSource;
  quote?: string;
  where?: string;
}

/**
 * Computes document service duration from valid hire/contract start date + last working day
 * and detects a mismatch of >= 0.5 years against the user's entered duration.
 * Never invents missing dates or defaults to today's clock.
 */
export function extractDocYearsOfService(params: {
  facts?: RawFact[] | null;
  checkRows?: Record<string, { status?: string | null; value?: unknown; user_value?: unknown; doc_value?: unknown; quote?: string | null; where?: string | null }> | null;
  answers?: Record<string, unknown> | null;
  isUS?: boolean;
}): ExtractedDocYearsResult | null {
  const { facts, checkRows, answers, isUS } = params;
  const list = Array.isArray(facts) ? facts : [];
  const a = answers || {};

  let userYears: number | null = null;
  if (hasExplicitYearsMonthsMeta(a)) {
    const yInt = parseValidWholeInt(a.yearsWhole);
    const mEmpty = a.months === "" || a.months === null || a.months === undefined;
    const mInt = mEmpty ? (yInt !== null ? 0 : null) : parseValidWholeInt(a.months);
    if (yInt !== null || (mInt !== null && mInt >= 0 && mInt <= 11)) {
      userYears = toDecimalYears(yInt ?? 0, mInt ?? 0);
    }
  }
  if (userYears === null && a.years !== undefined && a.years !== null && a.years !== "") {
    userYears = parseDurationInput(a.years, { preserveLegacyDecimal: true })?.decimalYears ?? parsePositiveNum(a.years);
  }
  if (userYears === null || !Number.isFinite(userYears) || userYears < 0) return null;

  const startPriority = (doc?: string) => (doc === "contract" ? 0 : doc === "agreement" ? 1 : doc === "letter" ? 2 : 3);
  const startFacts = list
    .filter((f) => f && (f.key === "contract_start" || f.key === "hire_date") && f.value != null && String(f.value).trim() !== "")
    .sort((x, y) => startPriority(x.document) - startPriority(y.document));
  const bestStartFact = startFacts.find((f) => Boolean(parseCalendarDate(f.value)));

  const startCandidates = [
    checkRows?.contract_start?.status ? checkRows.contract_start.value : checkRows?.contract_start?.doc_value,
    checkRows?.hire_date?.status ? checkRows.hire_date.value : checkRows?.hire_date?.doc_value,
    bestStartFact?.value,
  ];
  let startIso: string | null = null;
  for (const c of startCandidates) {
    const parsed = parseCalendarDate(c);
    if (parsed) {
      startIso = parsed;
      break;
    }
  }

  const endFacts = list
    .filter((f) => f && f.key === "last_day" && f.value != null && String(f.value).trim() !== "")
    .sort((x, y) => docPriority(x.document) - docPriority(y.document));
  const bestEndFact = endFacts.find((f) => Boolean(parseCalendarDate(f.value)));

  const endCandidates = [
    checkRows?.last_day?.status ? checkRows.last_day.value : checkRows?.last_day?.doc_value,
    bestEndFact?.value,
  ];
  let endIso: string | null = null;
  for (const c of endCandidates) {
    const parsed = parseCalendarDate(c);
    if (parsed) {
      endIso = parsed;
      break;
    }
  }

  if (!startIso || !endIso) return null;
  const startMs = new Date(`${startIso}T12:00:00Z`).getTime();
  const endMs = new Date(`${endIso}T12:00:00Z`).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;

  const dy = (endMs - startMs) / (365.25 * 864e5);
  if (Math.abs(userYears - dy) < 0.5) return null;

  const docYears = Math.round(dy * 10) / 10;
  const docParts = decimalToYearsAndMonths(dy);
  const docDisplay = `About ${formatDuration(docParts.years, docParts.months)}`;
  const isAns = a.years !== undefined && Math.abs(userYears - Number(a.years)) < 0.0005;
  const userDisplay = isAns
    ? formatDurationForMeta(userYears, a, "long") || `About ${userYears} years`
    : formatDurationValue(userYears, undefined, undefined, "long") || `About ${userYears} years`;

  return {
    docYears,
    docDisplay,
    userYears,
    userDisplay,
    startIso,
    endIso,
    source: bestStartFact ? normalizeDocSource(bestStartFact.document, isUS) : ("contract" as RowSource),
    quote: checkRows?.contract_start?.quote || bestStartFact?.quote || undefined,
    where: checkRows?.contract_start?.where || bestStartFact?.where || undefined,
  };
}

export interface ExtractedDocNonCompeteResult {
  value: "yes" | "no";
  display: string;
  source: RowSource;
  quote?: string;
  where?: string;
}

const NC_KEYWORD_RE = /\b(?:non-?compet(?:e|ing|ition)?|covenant\s+not\s+to\s+compete)\b/i;
const NC_WAIVED_RE =
  /(?:\b(?:waiv|releas|terminat|supersed|extinguish|void|cancel|eliminat|nullif)(?:e|es|ed|ing)?\b[^.]{0,60}\b(?:non-?compet\w*|covenant\s+not\s+to\s+compete)\b|\b(?:non-?compet\w*|covenant\s+not\s+to\s+compete)\b[^.]{0,60}\b(?:waived|released|void|terminated|extinguished|superseded|cancelled|no\s+longer\s+(?:in\s+effect|apply|applies))\b)/i;
const NC_AMBIGUOUS_RE = /\b(unclear|ambiguous|unknown|not\s+sure|unsure|cannot\s+tell|insufficient|maybe|uncertain|incomplete)\b/i;
const NC_NEG_VAL_RE = /^(?:no|none|not|absent|missing)\b|not\s+mentioned|no\s+non-?compet|does\s+not\s+(?:contain|include|have)\b/i;
const NC_POS_RE =
  /(?:^yes\b|\b\d+\s*(?:month|mo|year|yr|week)s?\b|\b(?:reaffirm\w*|surviv\w*|remain(?:s|ing)?\s+in\s+(?:full\s+force|effect)|continues?\s+to\s+apply|bound\s+by|shall\s+not\s+compete|prohibit\w*|restrictive\s+covenant)\b)/i;

function classifyNonCompeteFactClient(
  f: RawFact,
  requireKeyword: boolean,
): "yes" | "no" | "waived" | "uncertain" | null {
  if (!f || f.value === null || f.value === undefined) return null;
  const valStr = String(f.value).trim();
  if (!valStr) return null;
  const quoteStr = String(f.quote || "").trim();
  const combined = quoteStr ? `${valStr} ${quoteStr}` : valStr;

  if (requireKeyword && !NC_KEYWORD_RE.test(combined)) return null;
  if (NC_WAIVED_RE.test(combined)) return "waived";
  if (NC_AMBIGUOUS_RE.test(valStr.toLowerCase())) return "uncertain";

  const lowerVal = valStr.toLowerCase();
  if (NC_NEG_VAL_RE.test(lowerVal)) {
    if (
      quoteStr &&
      NC_KEYWORD_RE.test(quoteStr) &&
      NC_POS_RE.test(quoteStr) &&
      !NC_NEG_VAL_RE.test(quoteStr.toLowerCase()) &&
      !NC_WAIVED_RE.test(quoteStr)
    ) {
      return "yes";
    }
    return "no";
  }

  if (
    /^yes\b/i.test(lowerVal) ||
    /\b\d+\s*(?:month|mo|year|yr|week)s?\b/i.test(valStr) ||
    (!requireKeyword && /\b(reaffirm|remain\w*\s+in\s+(?:full\s+force|effect)|surviv|continues?\s+to\s+apply|prohibit)\b/i.test(valStr)) ||
    (NC_KEYWORD_RE.test(combined) && NC_POS_RE.test(combined))
  ) {
    return "yes";
  }

  return "uncertain";
}

/**
 * Combines non-compete evidence across contract / offer letter, separation agreement,
 * and explicit non-compete reaffirmations without duplicating or inventing clauses.
 */
export function extractDocNonCompete(
  facts: RawFact[] | undefined | null,
  isUS?: boolean,
): ExtractedDocNonCompeteResult | null {
  const list = Array.isArray(facts) ? facts : [];
  if (list.length === 0) return null;

  const primary = list.filter((f) => f && f.key === "non_compete" && f.value != null && String(f.value).trim() !== "");
  const secondary = list.filter(
    (f) => f && (f.key === "other" || f.key === "contract_mentioned" || f.key === "promotion_terms") && f.value != null && String(f.value).trim() !== "",
  );

  const docOrder = (doc?: string) => (doc === "contract" ? 0 : doc === "agreement" ? 1 : doc === "letter" ? 2 : 3);
  const sortFacts = (items: RawFact[]) => [...items].sort((a, b) => docOrder(a.document) - docOrder(b.document));

  for (const f of sortFacts(primary)) {
    if ((f.document === "agreement" || f.document === "letter") && classifyNonCompeteFactClient(f, false) === "waived") {
      return {
        value: "no",
        display: "No",
        source: normalizeDocSource(f.document, isUS),
        quote: f.quote || undefined,
        where: f.where || undefined,
      };
    }
  }

  const positives: RawFact[] = [];
  const negatives: RawFact[] = [];

  for (const f of sortFacts(primary)) {
    const cls = classifyNonCompeteFactClient(f, false);
    if (cls === "yes") positives.push(f);
    else if (cls === "no") negatives.push(f);
  }
  for (const f of sortFacts(secondary)) {
    if (classifyNonCompeteFactClient(f, true) === "yes") positives.push(f);
  }

  if (positives.length > 0) {
    const lead = positives[0];
    const bestQuoteFact = positives.find((p) => p.quote && String(p.quote).trim()) || lead;
    const wheres = Array.from(new Set(positives.map((p) => String(p.where || "").trim()).filter(Boolean)));
    const rawValStr = String(lead.value ?? "").trim();
    const durationMatch = `${rawValStr} ${bestQuoteFact.quote || ""}`.match(/\b(\d+|eighteen|twelve|twenty[- ]?four|six)\s*(?:-\s*)?(month|year|week)s?\b/i);
    return {
      value: "yes",
      display: durationMatch ? `Yes (${durationMatch[0]})` : "Yes",
      source: normalizeDocSource(lead.document, isUS),
      quote: bestQuoteFact.quote || undefined,
      where: wheres.join(" · ") || lead.where || undefined,
    };
  }

  if (negatives.length > 0 && primary.every((f) => classifyNonCompeteFactClient(f, false) === "no")) {
    const neg = negatives[0];
    return {
      value: "no",
      display: "No",
      source: normalizeDocSource(neg.document, isUS),
      quote: neg.quote || undefined,
      where: neg.where || undefined,
    };
  }

  return null;
}

export function parseOfferNumber(v: unknown): number | null {
  return parsePositiveNum(v);
}

/**
 * Returns only mismatches whose row has not yet been confirmed/resolved by the user.
 * Keeps sibling mismatch rows untouched when one row is resolved independently.
 */
export function findUnresolvedMismatches(
  rows: Rows,
  allMismatches: Array<{ key: string; label: string; userValue: number | string; docValue: number | string; docSource: RowSource; quote?: string; where?: string }>
) {
  return allMismatches.filter((m) => {
    const status = rows[m.key]?.status;
    return status !== "confirmed_by_user" && status !== "confirmed_from_document";
  });
}

/** Resolves a single mismatch row in-place while preserving any other unresolved rows. */
export function applySingleMismatchChoice(rows: Rows, key: string, pick: "user" | "doc"): Rows {
  const existing = rows[key];
  if (!existing) return rows;
  return {
    ...rows,
    [key]:
      pick === "user"
        ? { ...existing, value: existing.user_value, source: "answers", status: "confirmed_by_user" }
        : { ...existing, value: existing.doc_value, status: "confirmed_from_document" },
  };
}

/**
 * Converts backend or network errors from mismatch resolution, confirmation,
 * or report building into plain, customer-facing guidance with no HTTP codes or request IDs.
 */
export function toPlainReportErrorMessage(
  err: unknown,
  fallback = "We couldn't save your choice right now. Please try again."
): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : err && typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string"
          ? ((err as { message: string }).message)
          : "";

  const lower = raw.toLowerCase();
  if (lower.includes("yearly pay") || lower.includes("annual_pay") || lower.includes("annual pay") || /resolve.*pay\b/.test(lower)) {
    return "Your pay doesn't match your documents. Pick the right one in the red box above.";
  }
  if (lower.includes("your age") || /resolve.*age\b/.test(lower) || /mismatch.*age\b/.test(lower)) {
    return "Your age doesn't match your documents. Pick the right one in the red box above.";
  }
  if (lower.includes("mismatch") || lower.includes("conflict") || lower.includes("doesn't match") || lower.includes("does not match")) {
    return "One of your answers doesn't match your documents. Pick the right value in the red box above before continuing.";
  }
  if (lower.includes("confirm the check page") || lower.includes("attest") || lower.includes("agreed") || lower.includes("not ready")) {
    return "Please confirm every detail above and tick the confirmation box before building your report.";
  }
  if (!raw || /failed to fetch|networkerror|network error|load failed|timeout|timed out/i.test(lower)) {
    return fallback;
  }

  const sanitized = raw
    .replace(/\bHTTP(?:\s+Status)?\s*:?\s*\d{3}\b/gi, "")
    .replace(/\bstatus\s*(?:code)?\s*:?\s*\d{3}\b/gi, "")
    .replace(/\bRequest\s*ID\s*:?\s*[a-zA-Z0-9-]+\b/gi, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s:,-]+|[\s:,-]+$/g, "")
    .trim();

  if (!sanitized || /^\d{3}$/.test(sanitized) || sanitized.toLowerCase().includes("internal server error")) {
    return fallback;
  }
  return sanitized;
}
