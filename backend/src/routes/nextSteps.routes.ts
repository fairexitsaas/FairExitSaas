import { Router, Request, Response } from 'express'
import { ApiResponse } from '../utils/ApiResponse'
import { asyncHandler as h } from '../utils/asyncHandler'
import { validate } from '../middleware/validate'
import { createApiLimiter } from '../middleware/rateLimiter'
import * as V from '../validators/fairexit.validator'
import { nextStepsService } from '../services/nextSteps.service'

/** Public "Next steps" early-interest endpoints. No account and no case needed. */
const router = Router()

const signupLimiter = createApiLimiter('write', 10)
const clickLimiter = createApiLimiter('write', 60)

router.post('/signups', signupLimiter, validate({ body: V.nextStepsSignupSchema }), h(async (req: Request, res: Response) =>
  ApiResponse.created(res, await nextStepsService.signup(req.body), 'You are on the list')))

router.post('/clicks', clickLimiter, validate({ body: V.nextStepsClickSchema }), h(async (req: Request, res: Response) =>
  ApiResponse.ok(res, await nextStepsService.click(req.body.source))))

export default router
