'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link, { useLinkStatus } from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useAdmin } from './AdminContext'

function NavPendingSpinner({ badge }: { badge: string | null }) {
  const { pending } = useLinkStatus()
  if (pending) {
    return (
      <span
        aria-label="Opening"
        className="ml-auto inline-block w-3.5 h-3.5 shrink-0 rounded-full border-2 border-[#8fb0cf]/40 border-t-[#0eb28d] animate-spin"
      />
    )
  }
  if (badge) {
    return (
      <span className="ml-auto bg-[#0eb28d] text-[#04291f] text-[11px] font-extrabold rounded-[9px] px-[7px] py-0 leading-tight">
        {badge}
      </span>
    )
  }
  return <span className="ml-auto w-3.5 h-3.5 shrink-0" aria-hidden="true" />
}

export default function AdminSidebar({
  onClose,
  isMobileDrawer = false,
}: {
  onClose?: () => void
  isMobileDrawer?: boolean
} = {}) {
  const pathname = usePathname()
  const router = useRouter()
  const { openLawyerRequestsCount, currentUserEmail, authError, signOut } = useAdmin()
  const [mounted, setMounted] = useState(false)
  const [pendingNav, setPendingNav] = useState<{ href: string; from: string } | null>(null)
  const prefetchedRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    setMounted(true)
  }, [])

  const activePendingHref = pendingNav && pendingNav.from === pathname ? pendingNav.href : null

  const warmRoute = (href: string) => {
    if (href === pathname || prefetchedRef.current.has(href)) return
    prefetchedRef.current.add(href)
    router.prefetch(href)
  }

  const newRequestsCount = openLawyerRequestsCount

  const navLinks = [
    {
      href: '/admin/overview',
      label: 'Overview',
      icon: '▦',
      badge: null,
      isActive: pathname === '/admin/overview' || pathname === '/admin',
    },
    {
      href: '/admin/users',
      label: 'Users',
      icon: '≡',
      badge: null,
      isActive: pathname === '/admin/users',
    },
    {
      href: '/admin/lawyer-requests',
      label: 'Lawyer requests',
      icon: '↗',
      badge: newRequestsCount > 0 ? String(newRequestsCount) : null,
      isActive: pathname === '/admin/lawyer-requests' || pathname === '/admin/requests',
    },
    {
      href: '/admin/reports',
      label: 'Reports',
      icon: '▤',
      badge: null,
      isActive: pathname === '/admin/reports',
    },
    {
      href: '/admin/next-steps',
      label: 'Next steps',
      icon: '➜',
      badge: null,
      isActive: pathname === '/admin/next-steps',
    },
    {
      href: '/admin/lawyers',
      label: 'Lawyers',
      icon: '⚖',
      badge: null,
      isActive: pathname === '/admin/lawyers',
    },
    {
      href: '/admin/private-note',
      label: 'Private note',
      icon: '🔒',
      badge: null,
      isActive: pathname === '/admin/private-note',
    },
  ]

  const handleLinkClick = (href: string) => {
    if (href !== pathname) {
      setPendingNav({ href, from: pathname })
    }
    if (onClose) onClose()
  }

  const containerClasses = isMobileDrawer
    ? 'w-full h-full bg-[#062c55] text-[#cfdcea] p-[22px_16px] flex flex-col gap-1 select-none overflow-y-auto print:hidden'
    : 'hidden md:flex print:hidden w-[232px] shrink-0 bg-[#062c55] text-[#cfdcea] p-[22px_14px] sticky top-0 h-screen flex-col gap-1 select-none overflow-hidden z-30'

  const displayInitial = mounted && currentUserEmail ? currentUserEmail.charAt(0).toUpperCase() : 'O'
  const displayName = mounted && currentUserEmail ? currentUserEmail.split('@')[0] : 'Operator'
  const displayRole = mounted && authError ? 'Unauthorized' : 'Admin'

  return (
    <aside className={containerClasses} aria-label="Operations">
      {/* Brand & Subtitle & optional close button for mobile */}
      <div className="flex items-start justify-between">
        <div>
          <Link
            href="/admin/overview"
            prefetch={false}
            onMouseEnter={() => warmRoute('/admin/overview')}
            onFocus={() => warmRoute('/admin/overview')}
            onClick={() => handleLinkClick('/admin/overview')}
            className="block px-2.5 pt-0 pb-0 text-white hover:opacity-90 transition-opacity"
          >
            <div className="text-[18px] font-extrabold tracking-[-0.2px] leading-tight">
              FairExit
            </div>
          </Link>
          <div className="text-[10.5px] font-bold tracking-[0.9px] uppercase text-[#8fb0cf] px-2.5 pb-4">
            Operator · phase 1
          </div>
        </div>
        {isMobileDrawer && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 -mr-1 text-[#8fb0cf] hover:text-white rounded-md transition-colors cursor-pointer"
            aria-label="Close navigation"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* Navigation items */}
      <nav className="flex flex-col gap-1">
        {navLinks.map((item) => {
          const highlighted = activePendingHref ? activePendingHref === item.href : item.isActive
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={false}
              onMouseEnter={() => warmRoute(item.href)}
              onFocus={() => warmRoute(item.href)}
              onTouchStart={() => warmRoute(item.href)}
              onClick={() => handleLinkClick(item.href)}
              className={`flex items-center gap-2.5 py-2 px-2.5 rounded-lg text-[13.5px] font-semibold transition-colors duration-150 ${
                highlighted
                  ? 'bg-white/[0.12] text-white'
                  : 'text-[#cfdcea] hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              <span className="w-[18px] text-center opacity-85 text-sm">{item.icon}</span>
              <span>{item.label}</span>
              <NavPendingSpinner badge={item.badge} />
            </Link>
          )
        })}
      </nav>

      {/* Archive link */}
      <div className="text-[12px] text-[#8fb0cf] pt-2.5 px-2.5">
        <a
          href="#archived"
          onClick={(e) => {
            e.preventDefault()
            alert('Phase 1 archive view.')
          }}
          className="text-[#8fb0cf] hover:text-white transition-colors cursor-pointer"
        >
          Previous version (archived) →
        </a>
      </div>

      {/* Profile at bottom */}
      <div className="mt-auto flex items-center justify-between pt-3.5 px-2 border-t border-white/10 gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-[30px] h-[30px] rounded-full bg-[#0eb28d] text-[#04291f] font-extrabold text-sm flex items-center justify-center shrink-0">
            {displayInitial}
          </div>
          <div className="leading-tight min-w-0">
            <b className="text-white text-[12.5px] block font-bold truncate max-w-[105px]" title={mounted && currentUserEmail ? currentUserEmail : 'Operator'}>
              {displayName}
            </b>
            <small className="text-[#8fb0cf] text-[11px] block font-medium">
              {displayRole}
            </small>
          </div>
        </div>
        <button
          type="button"
          onClick={signOut}
          title="Sign out of backoffice"
          className="text-[11px] font-semibold text-[#8fb0cf] hover:text-white px-1.5 py-1 rounded bg-white/5 hover:bg-white/10 transition-colors shrink-0"
        >
          Sign out
        </button>
      </div>
    </aside>
  )
}
