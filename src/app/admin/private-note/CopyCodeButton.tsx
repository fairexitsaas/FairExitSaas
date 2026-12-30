'use client'

import React, { useState } from 'react'

export default function CopyCodeButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* clipboard unavailable */
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="border border-[#e7e4dd] bg-white hover:bg-[#f6f4ef] text-[#062c55] rounded-[8px] px-3 py-1.5 text-[12px] font-bold transition-colors cursor-pointer shrink-0"
    >
      {copied ? 'Copied ✓' : 'Copy'}
    </button>
  )
}
