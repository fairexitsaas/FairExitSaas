/**
 * The three Claude calls (Prompt A1, Prompt A2, Prompt B) for FairExit.
 * Inputs are assembled here; system prompts are loaded by fairexit/prompts.ts.
 */
import zlib from 'zlib'
import { db } from '../config/db'
import { env } from '../config/env'
import { ApiError } from '../utils/ApiError'
import { logger } from '../utils/logger'
import { callClaudeJson, ContentBlock, type ClaudeLogContext } from './claude.service'
import { documentService } from './document.service'
import { caseService } from './case.service'
import { systemPromptCallA, systemPromptCallA2, systemPromptCallB, promptSha256 } from '../fairexit/prompts'
import { mockCallA, mockCallA2, mockCallB } from '../fairexit/mocks'
import { parseDate, parseDays } from '../fairexit/values'
import { PER_YEAR, periodNearAmount, stripPayFrequency } from '../fairexit/payPeriod'
import type { CaseRow, CaseDocumentRow, CallAOutput, CallA2Output, DocKind } from '../fairexit/types'
import type { Jurisdiction } from '../fairexit/jurisdictions'

type CallName = 'A' | 'A2' | 'B'

function extractTextFromDocx(buffer: Buffer): string {
  try {
    let offset = 0
    while (offset < buffer.length - 4) {
      if (buffer.readUInt32LE(offset) === 0x04034b50) {
        const compressionMethod = buffer.readUInt16LE(offset + 8)
        const compressedSize = buffer.readUInt32LE(offset + 18)
        const fileNameLen = buffer.readUInt16LE(offset + 26)
        const extraLen = buffer.readUInt16LE(offset + 28)
        const fileName = buffer.toString('utf8', offset + 30, offset + 30 + fileNameLen)
        const dataStart = offset + 30 + fileNameLen + extraLen

        if (fileName === 'word/document.xml') {
          let xml = ''
          const slice = buffer.subarray(dataStart, dataStart + compressedSize)
          if (compressionMethod === 8) {
            xml = zlib.inflateRawSync(slice).toString('utf8')
          } else if (compressionMethod === 0) {
            xml = slice.toString('utf8')
          }
          if (xml) {
            return xml
              .replace(/<\/w:p>/g, '\n')
              .replace(/<w:br\/>/g, '\n')
              .replace(/<w:tab\/>/g, '\t')
              .replace(/<[^>]+>/g, '')
              .replace(/&amp;/g, '&')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&quot;/g, '"')
              .replace(/&apos;/g, "'")
              .trim()
          }
        }
        offset = dataStart + compressedSize
      } else {
        offset++
      }
    }
  } catch (err) {
    logger.warn('Error extracting text from docx', { error: (err as Error).message })
  }
  return buffer.toString('utf8').replace(/[^\x20-\x7E\t\r\n]/g, ' ').replace(/\s+/g, ' ').trim()
}

async function record(caseId: string, call: CallName, r: { status: 'ok' | 'error'; model?: string; usage?: { input_tokens: number; output_tokens: number }; durationMs?: number; error?: string; output?: unknown }) {
  await db().from('ai_calls').insert({
    case_id: caseId, call, status: r.status, model: r.model || env.ANTHROPIC_MODEL,
    input_tokens: r.usage?.input_tokens ?? null, output_tokens: r.usage?.output_tokens ?? null,
    duration_ms: r.durationMs ?? null, error: r.error?.slice(0, 2000) ?? null, output: r.output ?? null, prompt_sha256: promptSha256(call === 'A' ? 'A1' : call === 'A2' ? 'A2' : 'B'),
  }).then(({ error }) => { if (error) logger.warn('ai_calls insert failed', { message: error.message }) })
}

/** "Too many scans today": per-case daily limits on AI calls. */
export async function assertDailyLimit(caseId: string, call: CallName) {
  const limit = call === 'A' ? env.READS_PER_CASE_PER_DAY : call === 'A2' ? env.SECOND_LOOKS_PER_CASE_PER_DAY : env.BUILDS_PER_CASE_PER_DAY
  const since = new Date(Date.now() - 864e5).toISOString()
  const { count } = await db().from('ai_calls').select('id', { count: 'exact', head: true }).eq('case_id', caseId).eq('call', call).gte('created_at', since)
  if ((count || 0) >= limit) {
    throw new ApiError(429, call === 'A' ? 'Too many scans today. Try again tomorrow, or contact us.' : 'Daily limit reached for this report. Try again tomorrow.', [{ code: 'daily_limit', call, limit }])
  }
}

function docTitle(j: Jurisdiction, kind: DocKind) {
  return kind === 'letter' ? j.words.letter : j.words.contract
}

async function documentBlocks(c: CaseRow, j: Jurisdiction, kinds: DocKind[]): Promise<ContentBlock[]> {
  const files = await documentService.loadForAi(c, kinds)
  const blocks: ContentBlock[] = []
  for (const f of files) {
    try {
      const label = `${f.kind === 'letter' ? 'letter' : 'contract'}: the person's ${docTitle(j, f.kind)}, file ${f.page} of ${f.pages}`
      blocks.push({ type: 'text', text: `Document ${label}` })
      if (f.mime === 'application/pdf') {
        blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.data.toString('base64') }, title: label })
      } else if (f.mime === 'text/plain') {
        blocks.push({ type: 'document', source: { type: 'text', media_type: 'text/plain', data: f.data.toString('utf8') }, title: label })
      } else if (
        f.mime.includes('wordprocessingml') ||
        f.mime.includes('msword') ||
        f.storagePath?.endsWith('.docx') ||
        f.storagePath?.endsWith('.doc')
      ) {
        const text = extractTextFromDocx(f.data)
        blocks.push({ type: 'document', source: { type: 'text', media_type: 'text/plain', data: text }, title: label })
      } else {
        blocks.push({ type: 'image', source: { type: 'base64', media_type: f.mime, data: f.data.toString('base64') } })
      }
    } catch (docErr) {
      logger.error('Failed to prepare document block for AI, skipping document', {
        caseId: c.id,
        kind: f.kind,
        storagePath: f.storagePath,
        error: (docErr as Error).message,
      })
    }
  }
  return blocks
}

export const aiService = {
  /** CALL A · READ THE DOCUMENTS */
  async callA(c: CaseRow, j: Jurisdiction): Promise<CallAOutput> {
    const started = Date.now()
    try {
      let out: CallAOutput
      const uploadedDocs = await caseService.documents(c.id)
      const uploadedLetter = uploadedDocs.filter((d: CaseDocumentRow) => d.kind === 'letter' && d.status === 'uploaded')
      const uploadedContract = uploadedDocs.filter((d: CaseDocumentRow) => d.kind === 'contract' && d.status === 'uploaded')
      const hasContract = uploadedContract.length > 0 || c.contract_status === 'added'

      // Synchronize contract_status if contract documents exist
      if (uploadedContract.length > 0 && c.contract_status !== 'added') {
        await caseService.update(c.id, { contract_status: 'added' }).catch(() => undefined)
        c.contract_status = 'added'
      }

      if (env.AI_MODE === 'mock') {
        out = mockCallA(j, hasContract)
        await record(c.id, 'A', { status: 'ok', model: 'mock', durationMs: Date.now() - started })
        return out
      }

      const kindsToLoad: DocKind[] = []
      if (uploadedLetter.length > 0) kindsToLoad.push('letter')
      if (hasContract) kindsToLoad.push('contract')
      if (kindsToLoad.length === 0) kindsToLoad.push('letter', 'contract')

      const docs = await documentBlocks(c, j, kindsToLoad)
      const content: ContentBlock[] = [
        { type: 'text', text: `INPUT (JSON):\n${JSON.stringify({ jurisdiction: j, contract_given: hasContract }, null, 2)}` },
        ...docs,
        { type: 'text', text: 'Return the JSON described in CALL A only.' },
      ]
      const r = await callClaudeJson<CallAOutput>({ system: systemPromptCallA(j), content, maxTokens: env.CALL_A_MAX_TOKENS, label: 'Call A' })
      out = r.json
      if (!out || (!Array.isArray(out.facts) && !out.error)) throw new Error('Call A returned an unexpected shape')
      if (!Array.isArray(out.missing)) out.missing = []
      await record(c.id, 'A', { status: 'ok', model: r.model, usage: r.usage, durationMs: r.durationMs })
      logger.info('[CLAUDE][CALL_A_RESPONSE]', { caseId: c.id, model: r.model, durationMs: r.durationMs, factCount: out.facts.length })
      return out
    } catch (err) {
      await record(c.id, 'A', { status: 'error', error: (err as Error).message, durationMs: Date.now() - started })
      throw err
    }
  },

  /** CALL A2 · SECOND LOOK (one item, one document) */
  async callA2(c: CaseRow, j: Jurisdiction, input: { key: string; person_value: unknown; first_reading: { value: unknown; quote: string | null; where: string | null }; documentKind: DocKind }): Promise<CallA2Output> {
    const started = Date.now()
    try {
      let out: CallA2Output
      if (env.AI_MODE === 'mock') {
        out = mockCallA2(input)
      } else {
        const docs = await documentBlocks(c, j, [input.documentKind])
        if (!docs.length) throw ApiError.conflict('That document is no longer stored, so it cannot be read again')
        const payload = { key: input.key, person_value: input.person_value, first_reading: input.first_reading, document: `the ${docTitle(j, input.documentKind)} attached below` }
        const r = await callClaudeJson<CallA2Output>({
          system: systemPromptCallA2(),
          content: [{ type: 'text', text: `INPUT (JSON):\n${JSON.stringify(payload, null, 2)}` }, ...docs, { type: 'text', text: 'Return the JSON described in CALL A2 only.' }],
          maxTokens: env.CALL_A2_MAX_TOKENS,
          label: 'Call A2',
        })
        out = r.json
        await record(c.id, 'A2', { status: 'ok', model: r.model, usage: r.usage, durationMs: r.durationMs, output: { key: input.key, ...out } })
        return sanitizeA2(out, input.person_value, input.key)
      }
      await record(c.id, 'A2', { status: 'ok', model: 'mock', durationMs: Date.now() - started, output: { key: input.key, ...out } })
      return sanitizeA2(out, input.person_value, input.key)
    } catch (err) {
      await record(c.id, 'A2', { status: 'error', error: (err as Error).message, durationMs: Date.now() - started })
      throw err
    }
  },

  /** CALL B · WRITE THE REPORT */
  async callB(c: CaseRow, input: Record<string, unknown>, context?: ClaudeLogContext): Promise<Record<string, unknown>> {
    const started = Date.now()
    try {
      if (env.AI_MODE === 'mock') {
        logger.info('[CLAUDE][CALL_B_START]', { ...context, model: 'mock', attempt: 1 })
        const out = mockCallB(input)
        const durationMs = Date.now() - started
        await record(c.id, 'B', { status: 'ok', model: 'mock', durationMs })
        logger.info('[CLAUDE][CALL_B_SUCCESS]', { ...context, model: 'mock', durationMs, tokens: { input: 0, output: 0 } })
        console.log('=== CLAUDE CALL B (MOCK) FINISHED - GENERATED JSON RESPONSE ===')
        console.log(JSON.stringify(out, null, 2))
        return out
      }
      const r = await callClaudeJson<Record<string, unknown>>({
        system: systemPromptCallB(),
        content: [{ type: 'text', text: `INPUT (JSON):\n${JSON.stringify(input, null, 2)}\n\nReturn the JSON described in OUTPUT only.` }],
        maxTokens: env.CALL_B_MAX_TOKENS,
        label: 'Call B',
        context,
      })
      await record(c.id, 'B', { status: 'ok', model: r.model, usage: r.usage, durationMs: r.durationMs })
      console.log('=== CLAUDE CALL B FINISHED - GENERATED JSON RESPONSE ===')
      console.log(JSON.stringify(r.json, null, 2))
      logger.info('[CLAUDE][CALL_B_RESPONSE_JSON]', { ...context, response: r.json })
      return r.json
    } catch (err) {
      await record(c.id, 'B', { status: 'error', error: (err as Error).message, durationMs: Date.now() - started })
      throw err
    }
  },
}

const A2_MONEY_KEYS = new Set(['offer_amount', 'bonus_amount', 'pay', 'annual_pay', 'base_salary', 'pay_rate'])
const A2_PERIODIC_PAY_RE = /\b(per\s*hour|\/\s*h(?:ou)?r|hourly|per\s*week|\/\s*wk|weekly|per\s*month|\/\s*mo|monthly|bi-?weekly|semi-?monthly|per\s*day|daily)\b/i

function sanitizeA2(o: Partial<CallA2Output>, personValue?: unknown, key?: string): CallA2Output {
  let found: unknown = o.found_value ?? null
  let matches = !!o.matches_person
  let confidence: 'high' | 'low' = o.confidence === 'high' ? 'high' : 'low'
  const quote = typeof o.quote === 'string' ? o.quote.trim() : ''
  const normKey = String(key || '').trim()
  const isPayKey = normKey === 'pay' || normKey === 'annual_pay' || normKey === 'base_salary' || normKey === 'pay_rate'
  const isMoneyKey = !normKey || A2_MONEY_KEYS.has(normKey) || /^payment_items(_\d+)?$/.test(normKey)
  const isDayKey = normKey === 'days_to_decide' || normKey === 'advance_notice' || normKey === 'take_back'

  // Round 5 #9: "Look again" must agree with its own quote. Never return an unquoted assertion as high-confidence match.
  if (matches && !quote && found !== null) {
    confidence = 'low'
    matches = false
  }

  // Round 5 #9 (Pay period): never let periodic quote (e.g. $1,500/wk) overwrite converted annual pay ($78,000),
  // and only use dollar-quote substitution on actual monetary keys.
  const foundNum = typeof found === 'number'
    ? found
    : typeof found === 'string' && /^\s*\$?\s*[0-9][0-9,]*(\.\d+)?\s*$/.test(found)
      ? parseFloat(found.replace(/[$,\s]/g, ''))
      : null
  const quoted = Array.from(new Set(Array.from(quote.matchAll(/\$\s*([0-9][0-9,]*(?:\.\d+)?)/g)).map((m) => parseFloat(m[1].replace(/,/g, '')))))
  if (isMoneyKey && foundNum !== null && quoted.length > 0 && !quoted.some((q) => Math.abs(q - foundNum) < 0.5)) {
    // Round 6 #2: the period is the unit written next to the quoted amount. "Paid weekly" (pay frequency)
    // and pay that already says yearly are never multiplied (Nova Scotia: $182,000 x 52).
    const quotePeriod = isPayKey && quoted.length === 1 ? periodNearAmount(quote, quoted[0]) : null
    const quoteIsPeriodicPay = isPayKey && A2_PERIODIC_PAY_RE.test(stripPayFrequency(quote)) && quotePeriod !== null && quotePeriod !== 'year'
    const periodicFactor = quoteIsPeriodicPay && quotePeriod ? PER_YEAR[quotePeriod] : 1
    const annualizedFromQuote = quoteIsPeriodicPay && quoted.length === 1 ? Math.round(quoted[0] * periodicFactor) : null
    if (annualizedFromQuote && Math.abs(annualizedFromQuote - foundNum) <= 2) {
      const pv = typeof personValue === 'number' ? personValue : typeof personValue === 'string' ? parseFloat(personValue.replace(/[$,\s]/g, '')) : NaN
      if (Number.isFinite(pv)) matches = Math.abs(pv - foundNum) <= 2 || Math.abs(pv - quoted[0]) <= 2
    } else if (quoted.length === 1 && !quoteIsPeriodicPay) {
      found = quoted[0]
      const pv = typeof personValue === 'number' ? personValue : typeof personValue === 'string' ? parseFloat(personValue.replace(/[$,\s]/g, '')) : NaN
      if (Number.isFinite(pv)) matches = Math.abs(pv - quoted[0]) < 0.5
    } else if (quoteIsPeriodicPay && annualizedFromQuote && foundNum === quoted[0]) {
      if (normKey !== 'pay_rate') found = annualizedFromQuote
    } else {
      confidence = 'low'
      matches = false
    }
  }

  // Round 5 #9 (Days vs Date & Take-back consistency): never read a calendar date ("October 28, 2026") as days;
  // flag if found_value and quoted day count contradict.
  if (isDayKey && found !== null && found !== undefined && quote) {
    const dayMatches = Array.from(quote.matchAll(/\b(\d+|seven|twenty[- ]one|forty[- ]five)\s*(?:calendar\s+|business\s+|working\s+)?days?\b/gi))
    if (normKey !== 'take_back' && typeof found === 'string' && parseDays(found) === null && parseDate(found) !== null && dayMatches.length === 0) {
      found = null
      confidence = 'low'
      matches = false
    } else if (dayMatches.length === 1) {
      const qDays = parseDays(dayMatches[0][0])
      const fDays = parseDays(found)
      if (qDays !== null && fDays !== null && qDays !== fDays) {
        if (!A2_PERIODIC_PAY_RE.test(quote)) {
          found = normKey === 'take_back' ? `${qDays} days` : qDays
          const pv = parseDays(personValue)
          matches = pv !== null ? pv === qDays : false
        } else {
          confidence = 'low'
          matches = false
        }
      }
    }
  }

  return {
    found_value: found as CallA2Output['found_value'],
    quote: o.quote ?? null,
    where: o.where ?? null,
    matches_person: matches,
    confidence,
  }
}
