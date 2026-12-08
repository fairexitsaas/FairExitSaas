/* eslint-disable @typescript-eslint/no-explicit-any */
import { formatCourtDollarRangeK, formatCourtMonthsRange, normalizeDuplicateRangeText } from "./court-range";
import { formatDurationForMeta, formatDurationValue } from "./duration";
import { resolveDocumentOfferFromFacts } from "./payments";
import { resolveRoleOption } from "./roles";

const CA_PROVINCE_NAME_BY_CODE: Record<string, string> = {
  AB: "Alberta",
  BC: "British Columbia",
  SK: "Saskatchewan",
  MB: "Manitoba",
  ON: "Ontario",
  NB: "New Brunswick",
  NS: "Nova Scotia",
  PE: "Prince Edward Island",
  NL: "Newfoundland and Labrador",
  FED: "Federally regulated",
};

export interface SidebarRow {
  label: string;
  value: string;
}

export interface ReportReadySidebarModel {
  caseId: string;
  reportId: string | null;
  isCanada: boolean;
  regionName: string;
  rows: SidebarRow[];
  offerText: string | null;
  hasOffer: boolean;
  hasConditionalSplit: boolean;
  guaranteedOfferText: string | null;
  ifSignedOfferText: string | null;
  rangeFormatted: string | null;
  noticeWeeksText: string | null;
  courtMonthsText: string | null;
}

export interface ConfirmedFactRow {
  value?: unknown;
  status?: string | null;
  change_ack?: boolean;
  source?: string;
}

export interface ReportReadySidebarInput {
  activeCaseId?: string | null;
  formatDuration?: typeof formatDurationForMeta;
  cs?: {
    id?: string;
    country?: string;
    jurisdiction?: { country?: string; code?: string; name?: string } | null;
    answers?: Record<string, unknown> | null;
    freeResult?: Record<string, any> | null;
    extractedFacts?: Array<{ key?: string; value?: unknown; document?: string; confidence?: string | null }> | null;
    hasExtractedDocs?: boolean;
    report?: { reportId?: string | null; available?: boolean } | null;
  } | null;
  reportData?: {
    caseId?: string | null;
    reportId?: string | null;
    jurisdiction?: { country?: string; code?: string; name?: string } | null;
    numbers?: {
      country?: "CA" | "US";
      minimum?: { amount?: number | null; weeks?: number | null; none?: boolean } | null;
      range?: { low?: number; high?: number; lowMonths?: number; highMonths?: number } | null;
      offer?: number | null;
      guaranteedOffer?: number | null;
      payments?: {
        paidEitherWay?: number;
        ifSigned?: number;
        conditionalAdded?: number;
        isUserOverride?: boolean;
      } | null;
      factorValues?: Record<string, string>;
    } | null;
    answers?: Record<string, unknown> | null;
    confirmedFacts?: Record<string, ConfirmedFactRow> | null;
  } | null;
}

function isConfirmedRow(row: ConfirmedFactRow | undefined | null): boolean {
  if (!row) return false;
  return row.status === "confirmed" || (row.status === "corrected" && row.change_ack !== false);
}

function formatYesNoUnsure(raw: unknown, yesLabel = "Yes", noLabel = "No"): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "boolean") return raw ? yesLabel : noLabel;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s === "yes" || s === "true") return yesLabel;
  if (s === "no" || s === "false") return noLabel;
  if (s === "unsure" || s === "not_sure" || s === "not sure") return "Not sure";
  return String(raw).trim();
}

function formatKMoney(n: number): string {
  if (!Number.isFinite(n)) return "";
  return n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${Math.round(n)}`;
}

function formatOtherPay(rawObj: unknown, fallbackStr: unknown, isCanada: boolean): string | null {
  if (rawObj && typeof rawObj === "object" && !Array.isArray(rawObj)) {
    const entries = Object.entries(rawObj as Record<string, unknown>).filter(([, v]) => Boolean(v));
    if (entries.length === 0) return "None";
    const labels: Record<string, string> = {
      bonus: "Bonus",
      stock: "Stock/RSUs",
      benefits: isCanada ? "Benefits" : "Health benefits",
      commission: "Commission",
      pto: "PTO",
    };
    return entries.map(([k]) => labels[k.toLowerCase()] || k).join(", ");
  }
  if (typeof fallbackStr === "string" && fallbackStr.trim()) {
    const trimmed = fallbackStr.trim();
    if (trimmed.toLowerCase() === "benefits") return isCanada ? "Benefits" : "Health benefits";
    return trimmed;
  }
  return null;
}

/**
 * Builds the Report-Ready right sidebar exclusively from the current case/report's
 * confirmed answers and calculation outputs (never from localStorage or mock defaults).
 * Returns null if the case/report identity mismatches or reliable answers are unavailable.
 */
export function buildReportReadySidebarModel(input: ReportReadySidebarInput): ReportReadySidebarModel | null {
  const { activeCaseId, formatDuration = formatDurationForMeta, cs, reportData } = input;
  const caseId = activeCaseId || cs?.id || reportData?.caseId || null;
  if (!caseId) return null;

  // Reject mismatched case/report payloads so another session's data can never leak
  if (cs?.id && cs.id !== caseId) return null;
  if (reportData?.caseId && reportData.caseId !== caseId) return null;
  if (cs?.report?.reportId && reportData?.reportId && cs.report.reportId !== reportData.reportId) return null;

  const hasMatchingCase = Boolean(cs && (!cs.id || cs.id === caseId));
  const hasMatchingReport = Boolean(reportData && (!reportData.caseId || reportData.caseId === caseId));
  if (!hasMatchingCase && !hasMatchingReport) return null;

  const caseAnswers = cs?.answers && typeof cs.answers === "object" ? cs.answers : null;
  const reportAnswers = reportData?.answers && typeof reportData.answers === "object" ? reportData.answers : null;
  const answers: Record<string, any> = {
    ...(caseAnswers || {}),
    ...(reportAnswers || {}),
  };
  const cf = reportData?.confirmedFacts || {};

  const hasCoreAnswers =
    Object.keys(answers).some((k) =>
      [
        "age",
        "years",
        "yearsWhole",
        "salary",
        "pay",
        "province",
        "provinceName",
        "usState",
        "state",
        "role",
        "roleKey",
        "roleLabel",
        "reason",
        "ended",
        "union",
        "emptype",
      ].includes(k) &&
      answers[k] !== undefined &&
      answers[k] !== null &&
      String(answers[k]).trim() !== "",
    ) ||
    Boolean(isConfirmedRow(cf.age) || isConfirmedRow(cf.years) || isConfirmedRow(cf.pay) || isConfirmedRow(cf.offer_amount));

  if (!hasCoreAnswers) return null;

  const jurisdiction = reportData?.jurisdiction || cs?.jurisdiction || null;
  const countryRaw = (
    reportData?.numbers?.country ||
    jurisdiction?.country ||
    cs?.country ||
    answers.country ||
    ""
  )
    .toString()
    .toUpperCase();
  const isCanada = countryRaw === "US" ? false : countryRaw === "CA" ? true : !Boolean(answers.usState || answers.state);

  const provinceCode = typeof answers.province === "string" ? answers.province.trim().toUpperCase() : "";
  const isFedYes = String(answers.federal || "").trim().toLowerCase() === "yes";
  const provinceOrState = isCanada
    ? (isConfirmedRow(cf.province) && cf.province?.value
        ? CA_PROVINCE_NAME_BY_CODE[String(cf.province.value).toUpperCase()] || String(cf.province.value)
        : (typeof answers.provinceName === "string" && answers.provinceName.trim()) ||
          CA_PROVINCE_NAME_BY_CODE[provinceCode] ||
          (jurisdiction?.code !== "CA-FED" ? jurisdiction?.name : null) ||
          provinceCode ||
          null)
    : (isConfirmedRow(cf.state) && cf.state?.value
        ? String(cf.state.value)
        : (typeof answers.usState === "string" && answers.usState.trim()) ||
          (typeof answers.state === "string" && answers.state.trim()) ||
          (typeof answers.stateName === "string" && answers.stateName.trim()) ||
          jurisdiction?.name ||
          null);

  const rows: SidebarRow[] = [];

  const unionStr = formatYesNoUnsure(answers.union);
  if (unionStr) rows.push({ label: "Union member", value: unionStr });

  const empMap: Record<string, string> = {
    regular: "Regular employee",
    contract: "Fixed-term contract",
    commission: "Mostly commission / self-employed",
  };
  if (typeof answers.emptype === "string" && answers.emptype.trim()) {
    rows.push({ label: "Employment", value: empMap[answers.emptype.trim().toLowerCase()] || answers.emptype.trim() });
  }

  const signedStr = formatYesNoUnsure(answers.signed ?? answers.signed_yet ?? answers.signedYet);
  if (signedStr) rows.push({ label: "Signed yet?", value: signedStr });

  if (isCanada) {
    const fedStr = formatYesNoUnsure(answers.federal);
    if (fedStr) rows.push({ label: "Federally regulated", value: fedStr });
  }

  if (provinceOrState) {
    rows.push({ label: isCanada ? "Province" : "State", value: String(provinceOrState) });
  }

  // Confirmed age takes precedence over initial intake answer
  const confirmedAge = isConfirmedRow(cf.age) && cf.age?.value != null ? cf.age.value : null;
  const ageRaw = confirmedAge ?? answers.age;
  if (ageRaw !== undefined && ageRaw !== null && String(ageRaw).trim() !== "") {
    rows.push({ label: "Age", value: String(ageRaw).trim() });
  }

  // Confirmed years take precedence; otherwise preserve intake years/months formatting
  const confirmedYears = isConfirmedRow(cf.years) && cf.years?.value != null ? Number(cf.years.value) : null;
  const answerYears = answers.years !== undefined && answers.years !== null && String(answers.years).trim() !== "" ? Number(answers.years) : null;
  if (confirmedYears !== null && Number.isFinite(confirmedYears)) {
    const matchesAnswers = answerYears !== null && Math.abs(confirmedYears - answerYears) < 0.0005;
    const yearsFormatted = matchesAnswers
      ? formatDuration(confirmedYears, answers, "short")
      : formatDurationValue(confirmedYears, undefined, undefined, "short");
    if (yearsFormatted) rows.push({ label: "Years of service", value: yearsFormatted });
  } else if (answerYears !== null && Number.isFinite(answerYears)) {
    const yearsFormatted = formatDuration(answerYears, answers, "short") || `${answerYears} yrs`;
    rows.push({ label: "Years of service", value: yearsFormatted });
  } else if (answers.yearsWhole !== undefined && answers.yearsWhole !== null && String(answers.yearsWhole).trim() !== "") {
    const yearsFormatted = formatDuration(0, answers, "short");
    if (yearsFormatted) rows.push({ label: "Years of service", value: yearsFormatted });
  }

  // Confirmed pay takes precedence over initial salary
  const confirmedPay = isConfirmedRow(cf.pay) && cf.pay?.value != null ? Number(cf.pay.value) : null;
  const rawSalaryVal = confirmedPay ?? (answers.salary ?? answers.pay);
  const salaryNum = typeof rawSalaryVal === "number" ? rawSalaryVal : typeof rawSalaryVal === "string" ? parseFloat(rawSalaryVal.replace(/[^0-9.]/g, "")) : NaN;
  if (Number.isFinite(salaryNum) && salaryNum > 0) {
    rows.push({ label: "Pay", value: `${formatKMoney(salaryNum)}/yr` });
  }

  // Role / occupation
  const confirmedRole = isConfirmedRow(cf.role) && cf.role?.value ? String(cf.role.value) : null;
  const resolvedRole = resolveRoleOption(answers);
  const roleLabel =
    reportData?.numbers?.factorValues?.job_level ||
    (confirmedRole ? resolveRoleOption({ role: confirmedRole })?.label || confirmedRole : null) ||
    resolvedRole?.label ||
    (typeof answers.roleLabel === "string" && answers.roleLabel.trim()) ||
    (typeof answers.role === "string" && answers.role.trim()) ||
    null;
  if (roleLabel) {
    rows.push({ label: "Occupation", value: roleLabel });
  }

  // Ontario payroll (CA non-federal ON only) or Employer size (US)
  const isOntario = provinceCode === "ON" || provinceOrState === "Ontario";
  if (isCanada && isOntario && !isFedYes) {
    const payrollStr = formatYesNoUnsure(answers.payroll);
    if (payrollStr) rows.push({ label: "Employer payroll ≥ $2.5M", value: payrollStr });
  } else if (!isCanada && typeof answers.empsize === "string" && answers.empsize.trim()) {
    const empSizeMap: Record<string, string> = { big: "100+", small: "Under 100", unsure: "Not sure" };
    const key = answers.empsize.trim().toLowerCase();
    rows.push({ label: "Employer size (100+ employees)", value: empSizeMap[key] || answers.empsize.trim() });
  }

  const otherPayStr = formatOtherPay(isCanada ? answers.pay : answers.comp, answers.otherPay, isCanada);
  if (otherPayStr) {
    rows.push({ label: "Other pay", value: otherPayStr });
  }

  if (isCanada) {
    const reempMap: Record<string, string> = { no: "Not yet", soon: "Starting soon", yes: "Yes" };
    if (typeof answers.reemployed === "string" && answers.reemployed.trim()) {
      const k = answers.reemployed.trim().toLowerCase();
      rows.push({ label: "New job yet?", value: reempMap[k] || answers.reemployed.trim() });
    }

    const clauseStr = formatYesNoUnsure(answers.clause);
    if (clauseStr) rows.push({ label: "Min-only clause", value: clauseStr });

    const contractMap: Record<string, string> = {
      current: "Current · matches role",
      old: "Signed · role changed",
      changed: "Signed · role changed",
      none: "No written contract",
      unsure: "Not sure",
    };
    if (typeof answers.contract === "string" && answers.contract.trim()) {
      const k = answers.contract.trim().toLowerCase();
      rows.push({ label: "Contract", value: contractMap[k] || answers.contract.trim() });
    }
  }

  const endedRaw = answers.reason ?? answers.ended;
  const endedMap: Record<string, string> = {
    layoff: "Laid off",
    cause: "For cause",
    constructive: "Forced out",
    templayoff: "Temporary layoff",
    mass: "Big group",
    closure: "Site closed",
  };
  if (typeof endedRaw === "string" && endedRaw.trim()) {
    const k = endedRaw.trim().toLowerCase();
    rows.push({ label: "How it ended", value: endedMap[k] || endedRaw.trim() });
  }

  if (isCanada && typeof answers.market === "string" && answers.market.trim()) {
    const marketMap: Record<string, string> = { easy: "Many", mid: "Some", hard: "Few" };
    const k = answers.market.trim().toLowerCase();
    rows.push({ label: "Similar jobs nearby", value: marketMap[k] || answers.market.trim() });
  }

  if (typeof answers.redflag === "string" && answers.redflag.trim()) {
    const flagMap: Record<string, string> = {
      none: "Nothing unusual",
      mistreat: "Possible mistreatment",
      discrim: "Possible discrimination / retaliation",
      unpaid: isCanada ? "Unpaid bonus / wages" : "Unpaid wages / bonus / PTO",
    };
    const k = answers.redflag.trim().toLowerCase();
    rows.push({ label: "Anything flagged", value: flagMap[k] || answers.redflag.trim() });
  }

  // Offer resolution: report numbers -> confirmed offer row -> extracted facts -> intake answers
  const numbers = reportData?.numbers || null;
  const payments = numbers?.payments || null;
  const docOfferFromFacts = resolveDocumentOfferFromFacts(
    Array.isArray(cs?.extractedFacts) ? (cs.extractedFacts as Parameters<typeof resolveDocumentOfferFromFacts>[0]) : undefined,
  );
  const confirmedOfferNum =
    isConfirmedRow(cf.offer_amount) && cf.offer_amount?.value != null && Number.isFinite(Number(cf.offer_amount.value))
      ? Number(cf.offer_amount.value)
      : null;
  const answerOfferNum =
    answers.offer !== undefined && answers.offer !== null && answers.offer !== "" && answers.offer !== "—"
      ? Number(String(answers.offer).replace(/[$,\s]/g, ""))
      : null;
  const cleanAnswerOffer = answerOfferNum !== null && Number.isFinite(answerOfferNum) ? answerOfferNum : null;

  const hasConditionalSplit = Boolean(
    (payments && !payments.isUserOverride && (payments.conditionalAdded ?? 0) > 0 && payments.paidEitherWay != null && payments.ifSigned != null) ||
      (!payments &&
        docOfferFromFacts.hasConditionalSplit &&
        docOfferFromFacts.paidEitherWay !== null &&
        docOfferFromFacts.ifSigned !== null &&
        (cleanAnswerOffer === null ||
          Math.abs(cleanAnswerOffer - docOfferFromFacts.ifSigned) < 1 ||
          (docOfferFromFacts.paidEitherWay > 0 && Math.abs(cleanAnswerOffer - docOfferFromFacts.paidEitherWay) < 1))),
  );

  const paidEitherWayNum = payments?.paidEitherWay ?? docOfferFromFacts.paidEitherWay ?? null;
  const ifSignedNum = payments?.ifSigned ?? docOfferFromFacts.ifSigned ?? null;
  const singleOfferNum =
    numbers?.offer != null && Number.isFinite(numbers.offer)
      ? numbers.offer
      : confirmedOfferNum ?? cleanAnswerOffer ?? (docOfferFromFacts.amount != null && docOfferFromFacts.amount > 0 ? docOfferFromFacts.amount : null);

  let offerText: string | null = null;
  let guaranteedOfferText: string | null = null;
  let ifSignedOfferText: string | null = null;
  let hasOffer = false;

  if (hasConditionalSplit && paidEitherWayNum !== null && ifSignedNum !== null) {
    hasOffer = true;
    guaranteedOfferText = formatKMoney(paidEitherWayNum);
    ifSignedOfferText = formatKMoney(ifSignedNum);
    offerText = `${guaranteedOfferText} either way · ${ifSignedOfferText} if signed`;
  } else if (singleOfferNum !== null && singleOfferNum > 0) {
    hasOffer = true;
    guaranteedOfferText = formatKMoney(singleOfferNum);
    ifSignedOfferText = guaranteedOfferText;
    offerText = guaranteedOfferText;
  } else if (cf.offer_amount?.status === "not_in_docs" || cs?.hasExtractedDocs) {
    offerText = "Not in documents";
  } else if (cleanAnswerOffer === 0) {
    offerText = "$0";
  }

  if (offerText) {
    rows.push({ label: "Offer", value: offerText });
  }

  if (rows.length === 0) return null;

  // Authoritative range / minimum numbers (from report numbers first, else case's freeResult)
  const freeRes = cs?.freeResult || null;
  const minAmt =
    numbers?.minimum?.amount !== undefined && numbers?.minimum?.amount !== null
      ? Number(numbers.minimum.amount)
      : freeRes?.minimum?.amount !== undefined && freeRes?.minimum?.amount !== null
        ? Number(freeRes.minimum.amount)
        : null;
  const highAmt =
    numbers?.range?.high !== undefined && numbers?.range?.high !== null
      ? Number(numbers.range.high)
      : freeRes?.range?.high !== undefined && freeRes?.range?.high !== null
        ? Number(freeRes.range.high)
        : freeRes?.common_law?.highAmount !== undefined && freeRes?.common_law?.highAmount !== null
          ? Number(freeRes.common_law.highAmount)
          : null;

  const rangeFormatted =
    isCanada && minAmt !== null && highAmt !== null && Number.isFinite(minAmt) && Number.isFinite(highAmt)
      ? formatCourtDollarRangeK(minAmt, highAmt)
      : null;

  const noticeWeeksRaw =
    numbers?.minimum?.weeks !== undefined && numbers?.minimum?.weeks !== null
      ? Number(numbers.minimum.weeks)
      : freeRes?.minimum?.weeks !== undefined && freeRes?.minimum?.weeks !== null
        ? Number(freeRes.minimum.weeks)
        : null;
  const noticeWeeksText =
    noticeWeeksRaw !== null && Number.isFinite(noticeWeeksRaw) ? String(Number(noticeWeeksRaw.toFixed(2))) : null;

  const lowMonths =
    numbers?.range?.lowMonths !== undefined && numbers?.range?.lowMonths !== null
      ? Number(numbers.range.lowMonths)
      : freeRes?.common_law?.lowMonths !== undefined && freeRes?.common_law?.lowMonths !== null
        ? Number(freeRes.common_law.lowMonths)
        : null;
  const highMonths =
    numbers?.range?.highMonths !== undefined && numbers?.range?.highMonths !== null
      ? Number(numbers.range.highMonths)
      : freeRes?.common_law?.highMonths !== undefined && freeRes?.common_law?.highMonths !== null
        ? Number(freeRes.common_law.highMonths)
        : null;
  const courtMonthsText =
    lowMonths !== null && highMonths !== null && Number.isFinite(lowMonths) && Number.isFinite(highMonths)
      ? normalizeDuplicateRangeText(formatCourtMonthsRange(lowMonths, highMonths, "short"))
      : null;

  return {
    caseId,
    reportId: reportData?.reportId ?? cs?.report?.reportId ?? null,
    isCanada,
    regionName: String(provinceOrState || jurisdiction?.name || ""),
    rows,
    offerText,
    hasOffer,
    hasConditionalSplit,
    guaranteedOfferText,
    ifSignedOfferText,
    rangeFormatted,
    noticeWeeksText,
    courtMonthsText,
  };
}
