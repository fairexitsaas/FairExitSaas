import { Router, Request, Response } from 'express'
import { ApiResponse } from '../utils/ApiResponse'
import { asyncHandler as h } from '../utils/asyncHandler'
import { validate } from '../middleware/validate'
import { createApiLimiter } from '../middleware/rateLimiter'
import * as V from '../validators/fairexit.validator'
import { lawyerEarlyAccessService } from '../services/lawyerEarlyAccess.service'

/** Public early-access form for employment lawyers (/lawyers) and attorneys (/attorneys). */
const router = Router()

const submitLimiter = createApiLimiter('write', 10)

router.post(
  '/',
  submitLimiter,
  validate({ body: V.lawyerEarlyAccessSchema }),
  h(async (req: Request, res: Response) =>
    ApiResponse.created(res, await lawyerEarlyAccessService.create(req.body), 'Early access request received'),
  ),
)

export default router
