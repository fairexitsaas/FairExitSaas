#!/usr/bin/env node
/**
 * Replaces the `sources` in src/data/regions.json with the rows of
 * src/data/jurisdiction-sources.csv (Dec 1, 2026 pack, 193 official sources).
 *
 *   node scripts/apply-sources-csv.js
 *
 * - Each region's sources become that region's CSV rows, ids <CODE>-S1..Sn in CSV order.
 * - US "federal" rows become country_sources.US; Canada "federal" rows become CA-FED's sources.
 * - region_rules keep their facts; each rule's source_id is re-pointed to the matching new row
 *   (same URL + similar text, else the same position). A rule whose source no longer exists gets
 *   source_id null and is listed in the output, never silently re-cited.
 * - Extra sources that were added by hand in earlier rounds and are not in the CSV (ids that do not
 *   end in -S<number>, e.g. NY-GOL-5-336 and NY-LAB-193 from Round 2) are kept, unchanged, after the CSV rows.
 * - Every source is status "verified" (all CSV rows are Tier 1 = official) and checked 2026-12-01.
 */
const fs = require('fs')
const path = require('path')

const DATA = path.join(__dirname, '..', 'src', 'data')
const CHECKED = '2026-12-01'

function parseCsv(text) {
  const rows = []
  let row = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++ }
      else if (c === '"') q = false
      else cur += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cur); cur = ''
      if (row.some((x) => x !== '')) rows.push(row)
      row = []
    } else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows
}

const norm = (u) => u.trim().replace(/\/+$/, '')
const words = (s) => new Set(s.toLowerCase().match(/[a-z0-9.()§]+/g) || [])
function similarity(a, b) {
  const A = words(a), B = words(b)
  let inter = 0
  for (const w of A) if (B.has(w)) inter++
  return A.size + B.size ? (2 * inter) / (A.size + B.size) : 0
}

const [head, ...body] = parseCsv(fs.readFileSync(path.join(DATA, 'jurisdiction-sources.csv'), 'utf8'))
const col = (name) => head.findIndex((h) => h.startsWith(name))
const iCountry = col('Country'), iSlug = col('Page slug'), iSource = col('Source'), iCovers = col('What it covers'), iUrl = col('URL'), iTier = col('Tier')
const groups = {}
for (const r of body) {
  if (r[iTier].trim() !== '1') throw new Error(`Non-official row: ${r.join('|')}`)
  const key = `${r[iCountry]}:${r[iSlug]}`
  ;(groups[key] ||= []).push({ rule: r[iSource], section: r[iCovers], url: r[iUrl] })
}

const file = path.join(DATA, 'regions.json')
const data = JSON.parse(fs.readFileSync(file, 'utf8'))
const mkRows = (code, rows) =>
  rows.map((r, i) => ({ id: `${code}-S${i + 1}`, rule: r.rule, section: r.section, url: r.url, status: 'verified', checked: CHECKED }))

const used = new Set()
const nulled = [], review = []
let extrasKept = 0
for (const [code, reg] of Object.entries(data.regions)) {
  const key = `${code.startsWith('CA-') ? 'Canada' : 'US'}:${reg.slug}`
  const rows = groups[key]
  if (!rows) throw new Error(`No CSV rows for ${code} (${key})`)
  used.add(key)
  const next = mkRows(code, rows)
  const map = {}
  const extras = reg.sources.filter((o) => !/-S\d+$/.test(o.id))
  for (const old of extras) map[old.id] = old.id
  for (const old of reg.sources.filter((o) => /-S\d+$/.test(o.id))) {
    const m = /-S(\d+)$/.exec(old.id)
    const pos = m ? Number(m[1]) - 1 : -1
    let best = -1, bestScore = 0
    rows.forEach((r, i) => {
      const score = similarity(old.section, r.section) + (norm(old.url) === norm(r.url) ? 0.4 : 0)
      if (score > bestScore) { bestScore = score; best = i }
    })
    let pick = bestScore >= 0.7 ? best : (pos >= 0 && pos < rows.length ? pos : -1)
    if (pick >= 0 && pos >= 0 && pick !== pos && pos < rows.length) review.push(`${code} ${old.id}: text/url says S${pick + 1}, position says S${pos + 1}`)
    map[old.id] = pick >= 0 ? next[pick].id : null
  }
  for (const rule of reg.region_rules) {
    if (!rule.source_id) continue
    const to = map[rule.source_id]
    if (!to) nulled.push(`${rule.id} (was ${rule.source_id}): ${rule.topic}`)
    rule.source_id = to || null
  }
  reg.sources = [...next, ...extras]
  extrasKept += extras.length
}

const us = groups['US:federal'], ca = groups['Canada:federal']
if (!us || !ca) throw new Error('Missing federal rows')
data.country_sources.US = mkRows('US-FED', us)
// Canada "federal" = federally regulated employers; already CA-FED's region sources above.
used.add('US:federal'); used.add('Canada:federal')
const unused = Object.keys(groups).filter((k) => !used.has(k))
if (unused.length) throw new Error('CSV groups with no region: ' + unused.join(', '))

data.generated_at = new Date().toISOString()
data.pack = 'FairExit Round 4 (Dec 1, 2026) jurisdiction-sources.csv'
data.today = CHECKED
fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n')

const total = Object.values(data.regions).reduce((n, r) => n + r.sources.length, 0) + data.country_sources.US.length + data.country_sources.CA.length
console.log(`CSV rows: ${body.length}; sources written: ${total} (${total - extrasKept} from the CSV + ${extrasKept} kept from earlier rounds)`)
console.log(`Rules re-pointed: ok. Rules whose source is gone (source_id set to null): ${nulled.length}`)
nulled.forEach((x) => console.log('  - ' + x))
console.log(`Position/text disagreements to eyeball: ${review.length}`)
review.forEach((x) => console.log('  ? ' + x))
