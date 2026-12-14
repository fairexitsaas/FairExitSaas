/**
 * The paid flow after upload: AI reads (Call A) -> check page (+ second look, Call A2) ->
 * final agreement -> build (Call B) -> ready.
 */
import crypto from 'crypto'
import { env } from '../config/env'
import { ApiError } from '../utils/ApiError'
import { logger } from '../utils/logger'
import { reserveBackground, releaseBackground, runInBackground, runReservedBackground } from '../utils/background'
import { caseService, hasCompletedPostPaymentCollection } from './case.service'
import { aiService, assertDailyLimit } from './ai.service'
import { factsRepository } from '../repositories/facts.repository'
import { emailService } from './email.service'
import { storageService } from './storage.service'
import { renderReportPdf } from './pdf.service'
import * as CP from '../fairexit/checkPage'
import { computeFreeResult } from '../fairexit/freeCheck'
import { buildJurisdiction, normalizeCode, type Country } from '../fairexit/jurisdictions'
import { buildCallBInput } from '../fairexit/reportInputs'
import { summarizePayments, overlayConfirmedPaymentRows } from '../fairexit/payments'
import {
  validateShape,
  ruleWarnings,
  allowedAmounts,
  applyConfirmedPayToReportText,
  renderReportHtml,
  reportNumbers,
  filterVisibleChecks,
  formatConfirmedLineForTimezone,
  resolveReportTimeZone,
  ReportJson,
  RenderMeta,
} from '../fairexit/reportOutput'
import { resolveValidTimeZone } from '../fairexit/values'
import { sourcesFor, latestCheckedDate, regionRulesFor } from '../fairexit/regionData'
import { PROMPT_VERSION, promptSha256 } from '../fairexit/prompts'
import { RULES_VERSION } from '../fairexit/severanceRules'
import type { CaseRow, CheckState, DocKind } from '../fairexit/types'

function ctxOf(c: CaseRow): CP.CheckCtx {
  const check: CheckState = c.check_state && c.check_state.rows ? JSON.parse(JSON.stringify(c.check_state)) : { rows: {}, attested: false, attested_at: null }
  return { country: c.country, answers: JSON.parse(JSON.stringify(c.answers || {})), callA: CP.normalizeCallA(c.call_a), contractStatus: c.contract_status, check }
}

async function saveCtx(c: CaseRow, ctx: CP.CheckCtx, extra: Partial<CaseRow> = {}) {
  return caseService.update(c.id, { check_state: ctx.check, answers: ctx.answers, attested_at: ctx.check.attested_at, ...extra })
}

function jurisdictionOf(c: CaseRow) {
  const j = c.jurisdiction || (c.jurisdiction_code ? buildJurisdiction(c.jurisdiction_code) : null)
  if (!j) throw ApiError.badRequest('jurisdiction_not_covered')
  return j
}

function generateReportId() {
  const A = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  const b = crypto.randomBytes(6)
  return 'RPT-' + Array.from(b, (x) => A[x % 32]).join('')
}

function existingPreviousReport(c: CaseRow): Record<string, any> | null {
  const prev = (c.report_inputs as any)?.previousReport
  if (prev && prev.report && prev.report_ready_at) return prev
  if (c.report && c.report_ready_at) {
    return {
      report: c.report,
      report_id: c.report_id,
      report_ready_at: c.report_ready_at,
      report_pdf_path: c.report_pdf_path,
      report_delete_after: c.report_delete_after,
      input: (c.report_inputs as any)?.input || null,
      engine: (c.report_inputs as any)?.engine || null,
      rulesAsOf: (c.report_inputs as any)?.rulesAsOf || null,
      attested_at: c.attested_at || null,
      answers: c.answers ? JSON.parse(JSON.stringify(c.answers)) : null,
      jurisdiction: c.jurisdiction || null,
    }
  }
  return null
}

function hasPendingReprocessBuild(c: CaseRow): boolean {
  return Boolean((c.report_inputs as any)?.reprocessPendingBuild)
}

function completedReportRecord(c: CaseRow): {
  report: Record<string, any>
  report_id: string | null
  report_ready_at: string | null
  report_pdf_path: string | null
  report_delete_after: string | null
  input: any
  attested_at: string | null
  answers: Record<string, any>
  jurisdiction: any
  isPreviousFallback: boolean
} | null {
  if (c.status === 'ready' && c.report && !hasPendingReprocessBuild(c)) {
    return {
      report: c.report as Record<string, any>,
      report_id: c.report_id,
      report_ready_at: c.report_ready_at,
      report_pdf_path: c.report_pdf_path,
      report_delete_after: c.report_delete_after,
      input: (c.report_inputs as any)?.input || null,
      attested_at: c.attested_at,
      answers: (c.answers || {}) as Record<string, any>,
      jurisdiction: c.jurisdiction,
      isPreviousFallback: false,
    }
  }
  const prev = (c.report_inputs as any)?.previousReport
  if (prev && prev.report && prev.report_ready_at) {
    return {
      report: prev.report,
      report_id: prev.report_id || c.report_id,
      report_ready_at: prev.report_ready_at,
      report_pdf_path: prev.report_pdf_path || c.report_pdf_path,
      report_delete_after: prev.report_delete_after || c.report_delete_after,
      input: prev.input || (c.report_inputs as any)?.input || null,
      attested_at: prev.attested_at || c.attested_at,
      answers: (prev.answers || c.answers || {}) as Record<string, any>,
      jurisdiction: prev.jurisdiction || c.jurisdiction,
      isPreviousFallback: true,
    }
  }
  return null
}

const pdfArtifactCache = new Map<string, Buffer>()
const pdfArtifactJobs = new Map<string, Promise<{ buffer: Buffer; stored: boolean; path?: string }>>()
const PDF_ARTIFACT_CACHE_LIMIT = 3

function rememberPdfArtifact(key: string, buffer: Buffer) {
  if (pdfArtifactCache.size >= PDF_ARTIFACT_CACHE_LIMIT && !pdfArtifactCache.has(key)) {
    const oldest = pdfArtifactCache.keys().next().value
    if (oldest) pdfArtifactCache.delete(oldest)
  }
  pdfArtifactCache.set(key, buffer)
}

async function renderAndStorePdf(
  c: CaseRow,
  report: ReportJson,
  meta: RenderMeta,
  generationId: string,
  requestId?: string,
  options?: { targetPath?: string; deferCaseUpdate?: boolean },
) {
  const key = options?.targetPath ? `${c.id}:${c.report_id}:${generationId}` : `${c.id}:${c.report_id}`
  const existingJob = pdfArtifactJobs.get(key)
  if (existingJob) return existingJob

  const job = (async () => {
    const buffer = pdfArtifactCache.get(key) || await renderReportPdf(report, meta, { requestId, caseId: c.id, reportId: c.report_id || undefined, generationId })
    rememberPdfArtifact(key, buffer)
    const path = options?.targetPath || `${c.id}/${c.report_id}.pdf`
    const uploadStartedAt = Date.now()
    try {
      await storageService.upload(env.REPORTS_BUCKET, path, buffer, 'application/pdf')
      logger.info('[STORAGE][UPLOAD_COMPLETE]', { requestId, caseId: c.id, reportId: c.report_id, generationId, durationMs: Date.now() - uploadStartedAt, path })
    } catch (error) {
      logger.error('[STORAGE][UPLOAD_ERROR]', { requestId, caseId: c.id, reportId: c.report_id, generationId, durationMs: Date.now() - uploadStartedAt, message: (error as Error).message })
      if (options?.deferCaseUpdate) {
        throw error
      }
      await caseService.update(c.id, { status: 'ready', status_detail: 'pdf_pending', job_started_at: null })
      return { buffer, stored: false }
    }
    if (options?.deferCaseUpdate) {
      pdfArtifactCache.delete(key)
      return { buffer, stored: true, path }
    }
    try {
      await caseService.update(c.id, { status: 'ready', status_detail: null, job_started_at: null, report_pdf_path: path })
      pdfArtifactCache.delete(key)
      return { buffer, stored: true, path }
    } catch (error) {
      logger.error('[REPORT][STATUS_PERSIST_ERROR]', { requestId, caseId: c.id, reportId: c.report_id, generationId, stage: 'pdf_saved', message: (error as Error).message })
      return { buffer, stored: false }
    }
  })()

  pdfArtifactJobs.set(key, job)
  try {
    return await job
  } finally {
    if (pdfArtifactJobs.get(key) === job) {
      pdfArtifactJobs.delete(key)
    }
  }
}

async function executeReportBuildJob(
  c: CaseRow,
  claimed: CaseRow,
  input: Record<string, unknown>,
  rulesAsOf: string | null,
  generationId: string,
  reportId: string,
  requestedAt: number,
  requestId?: string,
): Promise<{ status: 'ready'; reportId: string; readyAt: string; pdfReady: boolean }> {
  let stage = 'claude'
  let savedReport: ReportJson | undefined
  let done: CaseRow | undefined
  const prevReport = existingPreviousReport(claimed) || existingPreviousReport(c)

  try {
    await caseService.update(c.id, { status_detail: 'claude' })
    const raw = await aiService.callB(c, input, { requestId, caseId: c.id, reportId, generationId })
    console.log('=== CLAUDE CALL B FINISHED - RAW JSON RESPONSE ===')
    console.log(JSON.stringify(raw, null, 2))

    stage = 'validation'
    const validationStartedAt = Date.now()
    const { ok, problems, report } = validateShape(raw)
    logger.info('[CLAUDE][JSON_VALIDATION]', { requestId, caseId: c.id, reportId, generationId, ok, durationMs: Date.now() - validationStartedAt, problemCount: problems.length })
    if (!ok) throw new Error('Call B output failed the shape check: ' + problems.join('; '))
    savedReport = report

    const warnings = ruleWarnings(
      report,
      (input.sources as Array<{ id: string }>).map((s) => s.id),
      allowedAmounts(input as Record<string, any>),
      (input as any)?.call_a?.facts || null,
    )
    if (warnings.length) logger.warn('[REPORT][RULE_WARNINGS]', { requestId, caseId: c.id, reportId, generationId, warnings })

    const now = new Date()
    const reportWithMeta = {
      ...report,
      _meta: {
        warnings,
        generated_at: now.toISOString(),
        rules_as_of: rulesAsOf,
        model: env.AI_MODE === 'mock' ? 'mock' : env.ANTHROPIC_MODEL,
        generation_id: generationId,
      },
    }

    if (prevReport) {
      // Reprocessing a previously completed report: render & upload PDF to a fresh path BEFORE
      // replacing the previous completed report, so a failure never loses the existing report.
      stage = 'pdf'
      await caseService.update(c.id, { status_detail: 'pdf' })
      const j = claimed.jurisdiction || jurisdictionOf(c)
      const sources = sourcesFor(j)
      const candidateAnswers = (claimed.answers || c.answers || {}) as Record<string, any>
      const candidateMeta: RenderMeta = {
        reportId,
        jurisdiction: j,
        sources,
        rulesAsOf: rulesAsOf || latestCheckedDate(sources),
        attestedAt: claimed.attested_at || c.attested_at,
        generatedAt: now.toISOString(),
        timezone:
          resolveValidTimeZone((claimed.report_inputs as any)?.timezone) ||
          resolveValidTimeZone((input as any)?.timezone) ||
          resolveValidTimeZone(candidateAnswers?.timezone) ||
          resolveValidTimeZone((claimed.consent as any)?.timezone) ||
          null,
        customerName: candidateAnswers?.customer_name || candidateAnswers?.name || (claimed.consent as any)?.name || null,
        numbers: reportNumbers(input, report.payments as any),
        answers: candidateAnswers,
        input,
      }
      const newPdfPath = `${c.id}/${reportId}-${generationId.slice(0, 8)}.pdf`
      const pdfResult = await renderAndStorePdf(
        { ...claimed, report_id: reportId },
        report,
        candidateMeta,
        generationId,
        requestId,
        { targetPath: newPdfPath, deferCaseUpdate: true },
      )
      if (!pdfResult.stored) {
        throw new Error('Failed to store updated PDF report')
      }
      const cleanReportInputs = { ...(claimed.report_inputs || {}) } as Record<string, unknown>
      delete cleanReportInputs.previousReport
      delete cleanReportInputs.reprocessPendingBuild
      delete cleanReportInputs.lastError
      delete cleanReportInputs.failedStage
      delete cleanReportInputs.errorAt

      stage = 'json_persistence'
      done = await caseService.update(c.id, {
        status: 'ready',
        status_detail: null,
        job_started_at: null,
        report: reportWithMeta as any,
        report_id: reportId,
        report_ready_at: now.toISOString(),
        report_pdf_path: newPdfPath,
        report_inputs: cleanReportInputs,
        docs_delete_after: new Date(now.getTime() + env.RETENTION_DOCS_DAYS * 864e5).toISOString(),
        report_delete_after: new Date(new Date(now).setMonth(now.getMonth() + env.RETENTION_REPORT_MONTHS)).toISOString(),
        rules_version: RULES_VERSION,
        prompt_version: PROMPT_VERSION,
        prompt_sha256: promptSha256('B'),
      })
      logger.info('[REPORT][COMPLETE]', { requestId, caseId: c.id, reportId, generationId, durationMs: Date.now() - requestedAt, pdfReady: true, reprocessed: true })
      releaseBackground(`build:${c.id}`)
      const completedCase = await caseService.get(c.id).catch(() => done)
      if (completedCase?.email && env.EMAIL_MODE === 'live') {
        runInBackground(`email:${c.id}:${generationId}`, 'Report Email', async () => {
          try {
            const token = await caseService.addToken(completedCase)
            await caseService.deliverReportEmail(completedCase, token, true)
          } catch (error) {
            logger.warn('[REPORT][EMAIL_ERROR]', { requestId, caseId: c.id, reportId, generationId, message: (error as Error).message })
          }
        })
      }
      return {
        status: 'ready',
        reportId,
        readyAt: now.toISOString(),
        pdfReady: true,
      }
    }

    stage = 'json_persistence'
    const persistenceStartedAt = Date.now()
    done = await caseService.update(c.id, {
      status: 'building', status_detail: 'pdf', job_started_at: claimed.job_started_at,
      report: reportWithMeta as any,
      report_ready_at: now.toISOString(),
      report_pdf_path: null,
      docs_delete_after: new Date(now.getTime() + env.RETENTION_DOCS_DAYS * 864e5).toISOString(),
      report_delete_after: new Date(new Date(now).setMonth(now.getMonth() + env.RETENTION_REPORT_MONTHS)).toISOString(),
      rules_version: RULES_VERSION, prompt_version: PROMPT_VERSION, prompt_sha256: promptSha256('B'),
    })
    logger.info('[REPORT][JSON_SAVED]', { requestId, caseId: c.id, reportId, generationId, durationMs: Date.now() - persistenceStartedAt })

    stage = 'pdf'
    const pdfResult = await renderAndStorePdf(done, report, flowService.renderMeta(done), generationId, requestId)
    if (pdfResult.stored) {
      logger.info('[REPORT][COMPLETE]', { requestId, caseId: c.id, reportId, generationId, durationMs: Date.now() - requestedAt, pdfReady: true })
      releaseBackground(`build:${c.id}`)
      const completedCase = await caseService.get(c.id).catch(() => null)
      if (completedCase?.email && env.EMAIL_MODE === 'live') {
        runInBackground(`email:${c.id}:${generationId}`, 'Report Email', async () => {
          try {
            const token = await caseService.addToken(completedCase)
            await caseService.deliverReportEmail(completedCase, token)
          } catch (error) {
            logger.warn('[REPORT][EMAIL_ERROR]', { requestId, caseId: c.id, reportId, generationId, message: (error as Error).message })
          }
        })
      }
    } else {
      logger.warn('[REPORT][JSON_READY]', { requestId, caseId: c.id, reportId, generationId, durationMs: Date.now() - requestedAt, pdfReady: false, stage: 'pdf_pending' })
    }

    return {
      status: 'ready',
      reportId,
      readyAt: now.toISOString(),
      pdfReady: pdfResult.stored,
    }
  } catch (error) {
    if (!prevReport && savedReport && (stage === 'json_persistence' || stage === 'pdf')) {
      const latest = done || await caseService.get(c.id).catch(() => null)
      const persistedForThisGeneration = latest?.report && latest.report_ready_at && (latest.report as any)?._meta?.generation_id === generationId
      if (persistedForThisGeneration && latest) {
        await caseService.update(c.id, { status: 'ready', status_detail: 'pdf_pending', job_started_at: null })
        logger.error('[PDF][ERROR]', { requestId, caseId: c.id, reportId, generationId, stage, message: (error as Error).message })
        return {
          status: 'ready',
          reportId,
          readyAt: latest.report_ready_at || new Date().toISOString(),
          pdfReady: false,
        }
      }
    }

    const lastError = (error as Error).message || 'Report generation failed'
    const failedStage = stage
    logger.error('[REPORT][FAILED]', { requestId, caseId: c.id, reportId, generationId, stage, durationMs: Date.now() - requestedAt, message: lastError })
    await caseService.update(c.id, {
      status: 'failed',
      status_detail: stage === 'claude' ? 'claude_failed' : stage === 'validation' ? 'validation_failed' : 'build_failed',
      job_started_at: null,
      ...(prevReport ? {
        report: prevReport.report,
        report_id: prevReport.report_id || reportId,
        report_ready_at: prevReport.report_ready_at,
        report_pdf_path: prevReport.report_pdf_path,
      } : {}),
      report_inputs: {
        ...(claimed?.report_inputs || {}),
        ...(prevReport ? { previousReport: prevReport, reprocessPendingBuild: true } : {}),
        lastError,
        failedStage,
        errorAt: new Date().toISOString(),
      },
    })
    throw error
  }
}

export const flowService = {
  // -------------------------------------------------------------------------
  // AI reads the documents (Call A)
  // -------------------------------------------------------------------------
  async startRead(c: CaseRow, requestId?: string) {
    if (!caseService.isPaid(c)) {
      throw ApiError.badRequest('Payment required before reading documents')
    }
    if (c.status === 'reading') return { started: false, status: c.status }
    if (c.status === 'building') throw ApiError.conflict('Your report is being built')

    const readKey = `read:${c.id}`
    if (!reserveBackground(readKey)) {
      return { started: false, status: 'reading' }
    }

    let j: ReturnType<typeof jurisdictionOf>
    let prevReport: Record<string, any> | null
    try {
      const docs = await caseService.documents(c.id)
      const r = caseService.readiness(c, docs)
      if (!r.letterPages) throw ApiError.badRequest('Add your severance letter first — the report needs at least that.')
      if (!r.contractOk) throw ApiError.badRequest('Add your contract, or tell us you never signed one / could not add it.')
      if (!hasCompletedPostPaymentCollection(c)) {
        throw ApiError.badRequest('Customer name and email must be saved before document processing can begin')
      }
      j = jurisdictionOf(c)
      await assertDailyLimit(c.id, 'A')
      const startedAt = new Date().toISOString()
      prevReport = existingPreviousReport(c)
      const nextReportInputs = prevReport
        ? {
            ...(c.report_inputs || {}),
            previousReport: prevReport,
            reprocessPendingBuild: true,
            lastError: null,
            failedStage: null,
          }
        : c.report_inputs && ((c.report_inputs as any).lastError || (c.report_inputs as any).failedStage)
        ? { ...(c.report_inputs || {}), lastError: null, failedStage: null }
        : undefined

      await caseService.update(c.id, {
        status: 'reading',
        status_detail: null,
        job_started_at: startedAt,
        ...(nextReportInputs ? { report_inputs: nextReportInputs } : {}),
      })
    } catch (error) {
      releaseBackground(readKey)
      throw error
    }

    runReservedBackground(readKey, 'Call A', async () => {
      try {
        const out = await aiService.callA(c, j)
        if (out.error === 'jurisdiction_not_covered') {
          await caseService.update(c.id, { status: 'failed', status_detail: 'jurisdiction_not_covered', job_started_at: null })
          return
        }
        const fresh = await caseService.get(c.id).catch(() => c)
        // Reset all review confirmation states so fresh extraction and conflicts are evaluated against the complete updated document set
        const keep: CheckState = { rows: {}, attested: false, attested_at: null, dismissed: [] }
        const freshPrev = existingPreviousReport(fresh) || prevReport
        const cleanInputs = freshPrev
          ? { ...(fresh.report_inputs || {}), previousReport: freshPrev, reprocessPendingBuild: true, lastError: null, failedStage: null }
          : fresh.report_inputs
          ? { ...(fresh.report_inputs || {}), lastError: null, failedStage: null }
          : undefined

        await factsRepository.saveExtractedFacts(c.id, null, out.facts || []).catch(() => undefined)
        await factsRepository.clearCorrectedFacts(c.id).catch(() => undefined)

        await caseService.update(c.id, {
          status: 'checking', status_detail: null, call_a: out, call_a_at: new Date().toISOString(), check_state: keep,
          attested_at: null, job_started_at: null, prompt_version: PROMPT_VERSION, prompt_sha256: promptSha256('A1'),
          ...(cleanInputs ? { report_inputs: cleanInputs } : {}),
        })
      } catch (err) {
        logger.error('Call A failed', { requestId, caseId: c.id, message: (err as Error).message })
        const fresh = await caseService.get(c.id).catch(() => c)
        const freshPrev = existingPreviousReport(fresh) || prevReport
        await caseService.update(c.id, {
          status: 'failed',
          status_detail: 'read_failed',
          job_started_at: null,
          ...(freshPrev ? {} : { call_a: null }),
          report_inputs: {
            ...(fresh.report_inputs || c.report_inputs || {}),
            ...(freshPrev ? { previousReport: freshPrev, reprocessPendingBuild: true } : {}),
            lastError: (err as Error).message || 'Scanner could not read documents',
            failedStage: 'read',
          },
        })
      }
    })
    return { started: true, status: 'reading' }
  },

  readStatus(c: CaseRow) {
    const isFailed = c.status === 'failed'
    return {
      status: c.status,
      statusDetail: c.status_detail,
      done: c.status === 'checking' || c.status === 'building' || c.status === 'ready',
      failed: isFailed,
      error: isFailed ? ((c.report_inputs as any)?.lastError || c.status_detail || 'Document reading failed') : null,
      readAt: c.call_a_at,
      missing: c.call_a?.missing || [],
      lowConfidenceKeys: (c.call_a?.facts || []).filter((f) => f.confidence === 'low').map((f) => f.key),
    }
  },

  // -------------------------------------------------------------------------
  // Check page
  // -------------------------------------------------------------------------
  assertCheckable(c: CaseRow) {
    if (!c.call_a) throw ApiError.conflict('Your documents have not been read yet')
    if (c.status === 'reading') throw ApiError.conflict('Your documents are being read')
    if (c.status === 'building') throw ApiError.conflict('Your report is being built')
  },

  checkModel(c: CaseRow) {
    if (!c.call_a) throw ApiError.conflict('Your documents have not been read yet')
    return CP.buildModel(ctxOf(c))
  },

  async rowAction(c: CaseRow, key: string, body: { action: string; value?: unknown; agreed?: boolean }) {
    this.assertCheckable(c)
    const ctx = ctxOf(c)
    const d = CP.rowDef(ctx, key)
    if (!d) throw ApiError.notFound(`No check row "${key}" on this page`)
    const o = CP.rec(ctx, key)
    let secondLook: unknown = null
    const coerce = (v: unknown) => {
      try {
        return CP.coerce(ctx, key, v)
      } catch (e) {
        throw ApiError.unprocessable((e as Error).message, [{ field: 'value', message: (e as Error).message }])
      }
    }
    const current = () => (d.source === 'answers' ? (d.fromAnswers ? d.fromAnswers(ctx.answers) : null) : o.doc_value)

    switch (body.action) {
      case 'confirm': {
        const v = current()
        if (v === null || v === undefined || v === '') throw ApiError.unprocessable('There is no value to confirm. Use "change" (or answer the question) instead.')
        CP.setRow(ctx, key, v, 'confirmed')
        CP.writeBackToAnswers(ctx, key, v)
        break
      }
      case 'answer': // "We need one more number" card
      case 'change': {
        const v = coerce(body.value)
        if (d.source === 'answers') {
          CP.setRow(ctx, key, v, 'confirmed', { user: v })
          CP.writeBackToAnswers(ctx, key, v)
          break
        }
        if (o.doc_value === null || o.doc_value === undefined) {
          CP.setRow(ctx, key, v, 'confirmed', { user: v })
          CP.writeBackToAnswers(ctx, key, v)
          break
        }
        if (CP.sameValue(v, o.doc_value)) {
          CP.setRow(ctx, key, o.doc_value, 'confirmed')
          break
        }
        // a different value than the document: second look (Call A2)
        await assertDailyLimit(c.id, 'A2')
        const kind: DocKind = o.source === 'contract' ? 'contract' : 'letter'
        const a2 = await aiService.callA2(c, jurisdictionOf(c), {
          key, person_value: v, first_reading: { value: o.doc_value, quote: o.quote, where: o.where }, documentKind: kind,
        })
        if (a2.matches_person) {
          // the document does say the person's value; our first reading was wrong
          CP.setRow(ctx, key, v, 'confirmed', { doc: v })
          const r = CP.rec(ctx, key)
          if (a2.quote) r.quote = a2.quote
          if (a2.where) r.where = a2.where
        } else {
          o.pending = { value: v, second_look: a2, at: new Date().toISOString() }
          ctx.check.attested = false
          ctx.check.attested_at = null
        }
        secondLook = { ...a2, documentValue: CP.normalizeFoundValue(ctx, key, a2.found_value) }
        break
      }
      case 'use_document': {
        const found = o.pending?.second_look?.found_value
        const docv = found !== null && found !== undefined ? CP.normalizeFoundValue(ctx, key, found) : o.doc_value
        if (docv === null || docv === undefined) throw ApiError.unprocessable('The document has no value for this item')
        const sl = o.pending?.second_look
        CP.setRow(ctx, key, docv, 'confirmed', { doc: docv })
        const r = CP.rec(ctx, key)
        if (sl?.quote) r.quote = sl.quote
        if (sl?.where) r.where = sl.where
        CP.writeBackToAnswers(ctx, key, docv)
        break
      }
      case 'keep_mine': {
        let docv = o.doc_value
        let mine: unknown
        if (o.pending) {
          const sl = o.pending.second_look
          docv = sl?.found_value !== null && sl?.found_value !== undefined ? CP.normalizeFoundValue(ctx, key, sl.found_value) : o.doc_value
          mine = body.value !== undefined ? coerce(body.value) : o.pending.value
        } else if (body.value !== undefined) {
          mine = coerce(body.value)
        } else {
          throw ApiError.conflict('Nothing to keep: change the value first')
        }
        if (docv === null || docv === undefined || CP.sameValue(mine, docv)) {
          CP.setRow(ctx, key, mine, 'confirmed', { user: mine, ...(docv !== undefined ? { doc: docv } : {}) })
        } else {
          CP.setRow(ctx, key, mine, 'corrected', { user: mine, doc: docv })
          if (body.agreed === true) {
            const updatedRow = CP.rec(ctx, key)
            updatedRow.change_ack = true
            updatedRow.change_ack_at = new Date().toISOString()
          }
        }
        CP.writeBackToAnswers(ctx, key, mine)
        break
      }
      case 'ack_change': {
        if (o.status !== 'corrected') throw ApiError.conflict('This row has no change to acknowledge')
        if (body.agreed !== true) throw ApiError.unprocessable('Tick the box to confirm your change')
        o.change_ack = true
        o.change_ack_at = new Date().toISOString()
        ctx.check.attested = false
        ctx.check.attested_at = null
        break
      }
      case 'not_in_docs':
        if (d.source === 'answers') throw ApiError.unprocessable('"Not in my documents" is only for document rows')
        CP.setRow(ctx, key, null, 'not_in_docs')
        break
      case 'not_sure':
        CP.setRow(ctx, key, current() ?? null, 'not_sure')
        break
      case 'reset':
        delete ctx.check.rows[key]
        ctx.check.attested = false
        ctx.check.attested_at = null
        break
      default:
        throw ApiError.unprocessable(`Unknown action "${body.action}"`)
    }
    const saved = await saveCtx(c, ctx)
    return { row: key, secondLook, page: CP.buildModel(ctxOf(saved)) }
  },

  async resolveConflict(c: CaseRow, key: string, body: { choice: 'document' | 'answers' | 'other' | 'not_sure'; value?: unknown }) {
    this.assertCheckable(c)
    const ctx = ctxOf(c)
    const card = CP.conflicts(ctx).find((x) => x.key === key)
    if (!card) throw ApiError.notFound(`No open conflict for "${key}"`)
    ctx.check.dismissed = Array.from(new Set([...(ctx.check.dismissed || []), key]))

    if (key === 'years' || key === 'age' || key === 'pay') {
      const v =
        body.choice === 'document'
          ? card.document.value
          : body.choice === 'answers'
          ? card.answers.value
          : body.choice === 'other'
          ? CP.coerce(ctx, key, body.value)
          : null
      if (body.choice === 'not_sure') {
        CP.setRow(ctx, key, card.answers.value, 'not_sure', { user: card.answers.value, doc: card.document.value })
      } else {
        CP.setRow(ctx, key, v, 'confirmed', { user: card.answers.value, doc: card.document.value })
        CP.writeBackToAnswers(ctx, key, v)
      }
    } else if (body.choice === 'document') {
      CP.setRow(ctx, key, card.document.value, 'confirmed')
      CP.writeBackToAnswers(ctx, key, card.document.value)
    } else if (body.choice === 'answers') {
      if (card.answers.value === 'unsure') CP.setRow(ctx, key, null, 'not_sure')
      else {
        const v = key === 'days_to_decide' || key === 'advance_notice' ? card.document.value : card.answers.value
        if ((key === 'days_to_decide' || key === 'advance_notice')) CP.setRow(ctx, key, v, 'not_sure')
        else {
          CP.setRow(ctx, key, card.answers.value, 'corrected', { user: card.answers.value, doc: card.document.value })
          CP.writeBackToAnswers(ctx, key, card.answers.value)
        }
      }
    } else if (body.choice === 'other') {
      let v: unknown
      try {
        v = CP.coerce(ctx, key, body.value)
      } catch (e) {
        throw ApiError.unprocessable((e as Error).message)
      }
      if (CP.sameValue(v, card.document.value)) CP.setRow(ctx, key, card.document.value, 'confirmed')
      else CP.setRow(ctx, key, v, 'corrected', { user: v, doc: card.document.value })
      CP.writeBackToAnswers(ctx, key, v)
    } else if (body.choice === 'not_sure') {
      CP.setRow(ctx, key, card.document.value, 'not_sure')
    } else {
      throw ApiError.unprocessable('choice must be document, answers, other or not_sure')
    }
    const saved = await saveCtx(c, ctx)
    return CP.buildModel(ctxOf(saved))
  },

  /** Confirm all individual check rows without auto-checking personal attestation (L2). */
  async confirmAllRows(c: CaseRow) {
    this.assertCheckable(c)
    const ctx = ctxOf(c)
    // Round 7 #3: Confirm all confirms every row except the red-box mismatches, which stay open for the
    // person to choose (no longer refused while a mismatch is open).
    CP.autoConfirmAll(ctx, { skipBlankAndFlagged: true })
    const saved = await saveCtx(c, ctx)
    return CP.buildModel(ctxOf(saved))
  },

  async attest(c: CaseRow, agreed: boolean, timezone?: string | null) {
    this.assertCheckable(c)
    if (!agreed) throw ApiError.unprocessable('Tick the final agreement to continue')
    const ctx = ctxOf(c)
    const validTz = resolveValidTimeZone(timezone)
    if (validTz && !resolveValidTimeZone(ctx.answers.timezone)) {
      ctx.answers.timezone = validTz
    }
    const openMismatch = CP.conflicts(ctx).find((x) => x.key === 'age' || x.key === 'pay')
    if (openMismatch) {
      throw ApiError.unprocessable(`Resolve the mismatch for ${openMismatch.title.toLowerCase()} before continuing`)
    }
    // Round 7 #3: the final agreement never confirms rows by itself. The report is built only from rows
    // the person confirmed (buildReport checks that every required row is confirmed on the server).
    ctx.check.attested = true
    ctx.check.attested_at = new Date().toISOString()
    const saved = await saveCtx(c, ctx)
    return CP.buildModel(ctxOf(saved))
  },

  async changeJurisdiction(c: CaseRow, newCountry: Country, newRegion: string) {
    this.assertCheckable(c)
    const code = normalizeCode(newRegion, newCountry)
    if (!code) throw ApiError.unprocessable(`Unknown or unsupported region: ${newRegion}`)
    const j = buildJurisdiction(code)
    if (!j) throw ApiError.unprocessable(`Jurisdiction not covered: ${newRegion}`)

    const answers = { ...(c.answers || {}) }
    if (newCountry === 'CA') {
      const provCode = code.slice(3)
      answers.province = provCode
      answers.provinceName = j.name
      // Round 7 #10: the federal answer follows the new region (CA-FED = Canada Labour Code).
      answers.federal = provCode === 'FED' ? 'yes' : 'no'
      delete answers.usState
      delete answers.state
      delete answers.stateName
      delete answers.warnNotice
      delete answers.miniWarn
      delete answers.others
      delete answers.deadline
      delete answers.advise
      delete answers.list
      delete answers.revoke
      delete answers.nc
      delete answers.promise
      delete answers.comp

      // Province-dependent logic within Canada:
      // In Ontario, §64 ESA requires knowing if payroll is over $2.5M.
      // Other provinces (e.g. BC, Alberta) do not have this statutory severance threshold.
      if (provCode !== 'ON') {
        delete answers.payroll
        delete answers.payrollGlobal
        delete answers.payrollUnknown
      } else if (answers.payroll === undefined || answers.payroll === null) {
        answers.payrollUnknown = true
      }
    } else {
      answers.usState = j.name
      answers.state = j.name
      answers.stateName = j.name
      delete answers.province
      delete answers.provinceName
      delete answers.federal
      delete answers.payroll
      delete answers.payrollGlobal
      delete answers.payrollUnknown
      delete answers.clause
      delete answers.minClause
      delete answers.reemployed
      delete answers.redflag

      // State-dependent cleanup within US
      delete answers.stateWarn
      delete answers.stateStatute
    }

    const checkState: CheckState = c.check_state && c.check_state.rows
      ? JSON.parse(JSON.stringify(c.check_state))
      : { rows: {}, attested: false, attested_at: null, dismissed: [] }

    if (newCountry === 'CA') {
      delete checkState.rows['state']
      checkState.rows['province'] = {
        value: code.slice(3),
        source: 'answers',
        status: 'confirmed',
        user_value: code.slice(3),
        doc_value: null,
        quote: null,
        where: null,
      }
    } else {
      delete checkState.rows['province']
      checkState.rows['state'] = {
        value: j.name,
        source: 'answers',
        status: 'confirmed',
        user_value: j.name,
        doc_value: null,
        quote: null,
        where: null,
      }
    }

    // Require user to review and re-attest for the new jurisdiction
    checkState.attested = false
    checkState.attested_at = null
    checkState.dismissed = []

    // Recalculate statutory severance and range for the new jurisdiction
    const newFreeResult = computeFreeResult(newCountry, answers)

    // Invalidate stale report artifacts and persist new jurisdiction
    const updated = await caseService.update(c.id, {
      country: newCountry,
      jurisdiction_code: code,
      jurisdiction: j,
      covered: true,
      answers,
      free_result: newFreeResult,
      check_state: checkState,
      attested_at: null,
      report: null,
      report_id: null,
      report_inputs: null,
      report_ready_at: null,
      report_pdf_path: null,
      status: 'checking',
      status_detail: null,
    })

    const ctx = ctxOf(updated)
    return {
      case: caseService.view(updated),
      page: CP.buildModel(ctx),
    }
  },

  // -------------------------------------------------------------------------
  // Build the report (Call B)
  // -------------------------------------------------------------------------
  async startBuild(c: CaseRow, requestId?: string, timezone?: string | null) {
    const requestedAt = Date.now()
    const validHeaderTz = resolveValidTimeZone(timezone)
    if (validHeaderTz && !resolveValidTimeZone(c.answers?.timezone)) {
      c = { ...c, answers: { ...(c.answers || {}), timezone: validHeaderTz } }
    }
    const generationKey = `build:${c.id}`
    logger.info('[REPORT][REQUESTED]', { requestId, caseId: c.id, reportId: c.report_id, status: c.status })

    if (c.status === 'building') {
      logger.info('[REPORT][ALREADY_PROCESSING]', { requestId, caseId: c.id, reportId: c.report_id, generationId: (c.report_inputs as any)?.generationId, stage: c.status_detail })
      return { started: false, status: 'building', reportId: c.report_id, generationId: (c.report_inputs as any)?.generationId }
    }

    // Idempotency: If valid report JSON is already saved and no reprocessing build is pending,
    // NEVER invoke Claude Call B again. Recover only the PDF/storage stage directly.
    const pendingReprocess = hasPendingReprocessBuild(c) || c.status === 'checking' || (c.status === 'failed' && (c.report_inputs as any)?.failedStage !== 'pdf')
    if (c.report && !pendingReprocess) {
      if (!c.report_pdf_path) {
        logger.info('[REPORT][RECOVERING_PDF_FROM_SAVED_JSON]', { requestId, caseId: c.id, reportId: c.report_id, generationId: (c.report_inputs as any)?.generationId })
        const pdfResult = await renderAndStorePdf(
          c,
          c.report as unknown as ReportJson,
          this.renderMeta(c),
          (c.report_inputs as any)?.generationId || 'recovery',
          requestId,
        )
        return { started: false, status: 'ready', reportId: c.report_id, readyAt: c.report_ready_at, pdfReady: pdfResult.stored }
      }
      logger.info('[REPORT][ALREADY_COMPLETE]', { requestId, caseId: c.id, reportId: c.report_id, pdfReady: true })
      return { started: false, status: 'ready', reportId: c.report_id, readyAt: c.report_ready_at, pdfReady: true }
    }

    this.assertCheckable(c)
    const ctx = ctxOf(c)
    const openMismatch = CP.conflicts(ctx).find((x) => x.key === 'age' || x.key === 'pay')
    if (openMismatch) {
      throw ApiError.unprocessable(`Resolve the mismatch for ${openMismatch.title.toLowerCase()} before building your report`)
    }
    const model = CP.buildModel(ctx)
    if (!ctx.check.attested) throw ApiError.unprocessable('Tick the final agreement before building your report')
    if (!model.build.allRequiredConfirmed) {
      const left = model.groups.flatMap((g: any) => g.rows || []).filter((r: any) => r.required && !r.counted).map((r: any) => r.label)
      throw ApiError.unprocessable(left.length ? `${model.build.label}: ${left.join(', ')}` : model.build.label)
    }

    const preparationStartedAt = Date.now()
    const { input, jurisdiction, engine, rulesAsOf } = buildCallBInput(c, ctx)
    const preparationDurationMs = Date.now() - preparationStartedAt
    const reportId = c.report_id || generateReportId()
    const generationId = crypto.randomUUID()
    logger.info('[REPORT][INPUT_PREPARED]', { requestId, caseId: c.id, reportId, generationId, durationMs: preparationDurationMs })

    if (!reserveBackground(generationKey)) {
      const existingGenerationId = (c.report_inputs as any)?.generationId
      logger.info('[REPORT][ALREADY_PROCESSING]', { requestId, caseId: c.id, reportId: c.report_id, generationId: existingGenerationId, stage: c.report ? 'pdf' : 'claude' })
      return { started: false, status: 'building', reportId: c.report_id, generationId: existingGenerationId }
    }

    let claimed: CaseRow | null
    const prevReport = existingPreviousReport(c)
    try {
      claimed = await caseService.claimBuild(c.id, {
        status: 'building', status_detail: 'preparing', job_started_at: new Date().toISOString(), report_id: reportId,
        jurisdiction, jurisdiction_code: jurisdiction.code,
        report_inputs: {
          input,
          engine,
          rulesAsOf,
          ...(resolveValidTimeZone((input as any)?.timezone) ? { timezone: resolveValidTimeZone((input as any)?.timezone) } : {}),
          generationId,
          rules_version: RULES_VERSION,
          prompt_version: PROMPT_VERSION,
          prompt_sha256: promptSha256(),
          ...(prevReport ? { previousReport: prevReport, reprocessPendingBuild: true } : {}),
        },
      })
    } catch (error) {
      releaseBackground(generationKey)
      throw error
    }

    if (!claimed) {
      releaseBackground(generationKey)
      const latest = await caseService.get(c.id)
      if (latest.status === 'building' || (latest.status === 'ready' && latest.report)) {
        logger.info(latest.status === 'building' ? '[REPORT][ALREADY_PROCESSING]' : '[REPORT][ALREADY_COMPLETE]', {
          requestId, caseId: c.id, reportId: latest.report_id, generationId: (latest.report_inputs as any)?.generationId, stage: latest.status_detail,
        })
        return { started: false, status: latest.status, reportId: latest.report_id, generationId: (latest.report_inputs as any)?.generationId }
      }
      throw ApiError.conflict('The report cannot be started from the current case status')
    }

    try {
      await assertDailyLimit(c.id, 'B')
    } catch (error) {
      releaseBackground(generationKey)
      await caseService.update(c.id, { status: 'checking', status_detail: null, job_started_at: null })
      throw error
    }

    runReservedBackground(generationKey, 'Call B', async () => {
      try {
        await executeReportBuildJob(
          c,
          claimed!,
          input,
          rulesAsOf,
          generationId,
          reportId,
          requestedAt,
          requestId,
        )
      } catch (err) {
        logger.error('[REPORT][BACKGROUND_JOB_ERROR]', { requestId, caseId: c.id, reportId, generationId, message: (err as Error).message })
      } finally {
        releaseBackground(generationKey)
      }
    })

    return {
      started: true,
      status: 'building',
      reportId,
      generationId,
    }
  },

  reportStatus(c: CaseRow) {
    const pendingReprocess = hasPendingReprocessBuild(c)
    const isReady = c.status === 'ready' && !!c.report && !pendingReprocess
    const isFailed = c.status === 'failed'
    const lastError = (c.report_inputs as any)?.lastError || null
    const failedStage = (c.report_inputs as any)?.failedStage || null
    const prevRec = completedReportRecord(c)
    return {
      status: c.status,
      statusDetail: c.status_detail,
      reportId: c.report_id,
      generationId: (c.report_inputs as any)?.generationId || null,
      stage: c.status === 'building' ? (c.status_detail || 'building') : isReady && !c.report_pdf_path ? 'pdf_pending' : c.status,
      ready: isReady,
      pdfReady: isReady && !!c.report_pdf_path,
      previousReportAvailable: Boolean(prevRec && (!isReady || prevRec.isPreviousFallback)),
      failed: isFailed,
      error: isFailed ? (lastError || (c.status_detail === 'build_failed' ? 'The AI analysis could not be completed for these documents. Please try again.' : c.status_detail || 'Report generation failed.')) : null,
      failedStage: isFailed ? failedStage : null,
      readyAt: c.report_ready_at,
      deleteAfter: c.report_delete_after,
    }
  },

  renderMeta(c: CaseRow): RenderMeta {
    const rec = completedReportRecord(c)
    const j = (rec?.jurisdiction || null) || jurisdictionOf(c)
    const sources = sourcesFor(j)
    const activeReport = rec ? rec.report : (c.report as any)
    const activeInput = rec ? rec.input : (c.report_inputs as any)?.input
    const activeAnswers = rec ? rec.answers : ((c.answers || {}) as Record<string, any>)
    const resolvedTz =
      resolveValidTimeZone((c.report_inputs as any)?.timezone) ||
      resolveValidTimeZone(activeInput?.timezone) ||
      resolveValidTimeZone(activeAnswers?.timezone) ||
      resolveValidTimeZone(c.answers?.timezone) ||
      resolveValidTimeZone((c.consent as any)?.timezone) ||
      null
    return {
      reportId: (rec?.report_id ?? c.report_id) || 'RPT-PENDING',
      jurisdiction: j,
      sources,
      rulesAsOf: activeReport?._meta?.rules_as_of || latestCheckedDate(sources),
      attestedAt: rec ? rec.attested_at : c.attested_at,
      generatedAt: (rec?.report_ready_at ?? c.report_ready_at) || new Date().toISOString(),
      timezone: resolvedTz,
      customerName: activeAnswers?.customer_name || activeAnswers?.name || (c.consent as any)?.name || null,
      numbers: reportNumbers(activeInput, activeReport?.payments || null),
      answers: activeAnswers,
      input: activeInput,
    }
  },

  report(c: CaseRow) {
    const rec = completedReportRecord(c)
    if (!rec) throw ApiError.conflict(c.report_id && !c.report && c.report_ready_at ? 'This report was deleted under the 12-month retention rule' : 'Your report is not ready yet')
    const { _meta, ...storedReport } = rec.report
    const meta = this.renderMeta(c)
    // Round 6 #3: the narrative uses the pay the person confirmed, not the document figure.
    const rawReport = applyConfirmedPayToReportText(storedReport, meta)
    const tz = resolveReportTimeZone(meta)
    const rawCallAFacts = Array.isArray(meta.input?.call_a?.facts) ? meta.input.call_a.facts : []
    const overlaidFacts = overlayConfirmedPaymentRows(rawCallAFacts, (meta.input?.confirmed_facts?.rows || c.check_state?.rows || {}) as Record<string, any>)
    const callAPaymentFacts = overlaidFacts.filter(
      (f: any) => f && (f.key === 'payment_items' || /^payment_items_\d+$/.test(String(f.key || ''))),
    )
    const shouldHydratePayments = Boolean((rawReport.payments && typeof rawReport.payments === 'object') || callAPaymentFacts.length > 0)
    const reconciledPayments = shouldHydratePayments
      ? summarizePayments(rawReport.payments || null, callAPaymentFacts)
      : null
    const report: Record<string, any> = {
      ...rawReport,
      ...(reconciledPayments
        ? {
            payments: {
              ...(rawReport.payments && typeof rawReport.payments === 'object' ? rawReport.payments : {}),
              unconditional: reconciledPayments.eitherWay,
              conditional: reconciledPayments.ifSignedItems,
              owed_anyway: reconciledPayments.owedAnyway,
              held_or_forfeited: reconciledPayments.heldOrForfeited,
              total_unconditional: reconciledPayments.paidEitherWay,
              total_if_signed: reconciledPayments.ifSigned,
            },
          }
        : {}),
      ...(typeof rawReport.confirmed_line === 'string'
        ? { confirmed_line: formatConfirmedLineForTimezone(rawReport.confirmed_line, meta.attestedAt || meta.generatedAt, tz) }
        : {}),
      ...(Array.isArray(rawReport.checks)
        ? { checks: filterVisibleChecks(rawReport.checks, meta) }
        : {}),
    }
    return {
      caseId: c.id,
      reportId: rec.report_id,
      readyAt: rec.report_ready_at,
      deleteAfter: rec.report_delete_after,
      timezone: tz,
      jurisdiction: meta.jurisdiction,
      rulesAsOf: meta.rulesAsOf,
      report,
      numbers: meta.numbers || null,
      answers: meta.answers || null,
      confirmedFacts: meta.input?.confirmed_facts?.rows || null,
      sources: meta.sources.filter((s) => (report.citations_used || []).includes(s.id)),
      isPreviousReport: rec.isPreviousFallback,
    }
  },

  html(c: CaseRow) {
    const rec = completedReportRecord(c)
    if (!rec) throw ApiError.conflict('Your report is not ready yet')
    return renderReportHtml(rec.report as unknown as ReportJson, this.renderMeta(c))
  },

  async pdf(c: CaseRow, requestId?: string): Promise<Buffer> {
    const rec = completedReportRecord(c)
    if (!rec) throw ApiError.conflict('Your report is not ready yet')
    if (rec.report_pdf_path) {
      try {
        return await storageService.download(env.REPORTS_BUCKET, rec.report_pdf_path)
      } catch {
        /* re-render below */
      }
    }
    try {
      const result = await renderAndStorePdf(
        { ...c, report_id: rec.report_id },
        rec.report as unknown as ReportJson,
        this.renderMeta(c),
        (c.report_inputs as any)?.generationId || 'recovery',
        requestId,
        rec.isPreviousFallback ? { targetPath: rec.report_pdf_path || undefined, deferCaseUpdate: true } : undefined,
      )
      if (result.stored) {
        logger.info('[REPORT][PDF_RECOVERED]', { requestId, caseId: c.id, reportId: rec.report_id, generationId: (c.report_inputs as any)?.generationId })
      }
      return result.buffer
    } catch (e) {
      if (!rec.isPreviousFallback) {
        await caseService.update(c.id, { status: 'ready', status_detail: 'pdf_pending', job_started_at: null })
      }
      logger.error('[PDF][RETRY_ERROR]', { requestId, caseId: c.id, reportId: rec.report_id, generationId: (c.report_inputs as any)?.generationId, message: (e as Error).message })
      throw e
    }
  },

  deadlines(c: CaseRow) {
    const ctx = ctxOf(c)
    const val = (k: string) => CP.confirmedValue(ctx, k)
    const items: Array<{ key: string; label: string; date?: string | null; days?: number | null; note?: string }> = []
    if (c.country === 'CA') {
      if (val('sign_by')) items.push({ key: 'sign_by', label: 'Decide by', date: String(val('sign_by')) })
      if (val('last_day')) items.push({ key: 'last_day', label: 'Last day of work', date: String(val('last_day')) })
      if (val('benefits_end')) items.push({ key: 'benefits_end', label: 'Benefits end', date: String(val('benefits_end')) })
    } else {
      // Round 6 #6: a bucket code such as 'short' is not a number of days.
      if (val('days_to_decide') != null && Number.isFinite(Number(val('days_to_decide')))) items.push({ key: 'days_to_decide', label: 'Days to decide', days: Number(val('days_to_decide')), note: 'Counted from the day you received the agreement.' })
      if (val('take_back') === 'yes') items.push({ key: 'take_back', label: 'Days to change your mind after signing', days: 7 })
      if (val('last_day')) items.push({ key: 'last_day', label: 'Last day of work', date: String(val('last_day')) })
      if (val('final_pay_date')) items.push({ key: 'final_pay_date', label: 'Final pay date', date: String(val('final_pay_date')) })
    }
    const j = c.jurisdiction
    const regional = j && j.regime !== 'us_federal_only'
      ? regionRulesFor(j).filter((r) => r.topic === 'Deadline' && r.status === 'confirmed').map((r) => ({ id: r.id, text: r.fact, sourceId: r.source_id }))
      : []
    return { remind: c.remind, items, regional }
  },
}
