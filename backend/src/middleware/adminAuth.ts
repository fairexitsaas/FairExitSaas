import crypto from 'crypto'
import type { Request, Response, NextFunction } from 'express'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../config/supabase'
import { ApiError } from '../utils/ApiError'
import { isAdminUser } from './caseAccess'

/**
 * Admin-only authentication + role check with:
 *   1. In-flight deduplication (concurrent admin requests with the same JWT share 1 getUser call)
 *   2. Short-TTL verified-admin cache (60s, capped at JWT `exp` claim, SHA-256 token key)
 *
 * Used ONLY on /api/v1/admin/* so normal user/report routes are completely unaffected.
 */
const AUTH_CACHE_TTL_MS = 60_000
const AUTH_CACHE_MAX = 500

interface CachedAdmin {
  user: User
  isAdmin: boolean
  expiresAt: number
}

const verifiedCache = new Map<string, CachedAdmin>()
const inFlight = new Map<string, Promise<CachedAdmin>>()

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

/** Reads JWT `exp` (ms) strictly to cap cache lifetime; signature is always verified by Supabase. */
function readJwtExpMs(token: string): number | null {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { exp?: unknown }
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

function setCached(key: string, entry: CachedAdmin) {
  if (!entry.isAdmin) return // Never cache non-admin denials so role promotions take effect immediately.
  if (verifiedCache.size >= AUTH_CACHE_MAX && !verifiedCache.has(key)) {
    const oldest = verifiedCache.keys().next().value
    if (oldest) verifiedCache.delete(oldest)
  }
  verifiedCache.set(key, entry)
}

export function clearAdminAuthCache() {
  verifiedCache.clear()
  inFlight.clear()
}

export async function adminAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization
    if (!authHeader) {
      throw ApiError.unauthorized('Authorization header is missing')
    }
    const [scheme, token] = authHeader.split(' ')
    if (scheme !== 'Bearer' || !token) {
      throw ApiError.unauthorized('Invalid authorization header format. Expected "Bearer <token>"')
    }

    const key = hashToken(token)
    const now = Date.now()
    const cached = verifiedCache.get(key)
    if (cached && cached.expiresAt > now) {
      req.user = cached.user
      req.token = token
      req.isAdmin = true
      return next()
    }
    if (cached) verifiedCache.delete(key)

    let pending = inFlight.get(key)
    if (!pending) {
      pending = (async () => {
        const { data, error } = await supabase.auth.getUser(token)
        if (error || !data.user) {
          throw ApiError.unauthorized(error?.message || 'Invalid or expired authentication token')
        }
        const isAdmin = await isAdminUser(data.user.id, data.user.app_metadata?.role)
        const jwtExpMs = readJwtExpMs(token)
        const ttlExp = Date.now() + AUTH_CACHE_TTL_MS
        const expiresAt = jwtExpMs !== null ? Math.min(ttlExp, jwtExpMs) : ttlExp
        const entry: CachedAdmin = { user: data.user, isAdmin, expiresAt }
        setCached(key, entry)
        return entry
      })()
      inFlight.set(key, pending)
      pending.finally(() => {
        if (inFlight.get(key) === pending) inFlight.delete(key)
      }).catch(() => undefined)
    }

    const result = await pending
    if (!result.isAdmin) {
      throw ApiError.forbidden('Admins only')
    }
    req.user = result.user
    req.token = token
    req.isAdmin = true
    next()
  } catch (error) {
    next(error)
  }
}
