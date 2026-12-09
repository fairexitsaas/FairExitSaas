import { describe, it, expect } from 'vitest'
import {
  shouldSkipUSGroupLayoffQuestions,
  resolveUSNextStep,
  resolveUSPrevStep,
} from '../../../src/lib/free-check-verdict'

describe('Round 5 item 3 — US "Just me" (others = me)', () => {
  it('skips the ages-and-titles question and site-size question in every state', () => {
    expect(shouldSkipUSGroupLayoffQuestions('', 'me')).toBe(true)
    expect(shouldSkipUSGroupLayoffQuestions('', 'few')).toBe(false)
    expect(resolveUSNextStep('clause-q2', '', 'me')).toBe('clause-q4')
    expect(resolveUSPrevStep('clause-q4', '', 'me')).toBe('clause-q2')
    expect(resolveUSNextStep('clause-q2', 'yes', 'few')).toBe('clause-q3')
  })
})
