import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const FALLBACK_URL = 'https://kvqxcidparapfarxdbzo.supabase.co'
  const FALLBACK_KEY =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2cXhjaWRwYXJhcGZhcnhkYnpvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE3OTMwMzAsImV4cCI6MjEwNzM2OTAzMH0.r7gJ0cMlEjygr1N1v2ABPSpieRjgD3ATk0PUEkQGXSc'

  const supabaseUrl =
    (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_URL.trim() !== '')
      ? process.env.NEXT_PUBLIC_SUPABASE_URL.trim()
      : (process.env.SUPABASE_URL && process.env.SUPABASE_URL.trim() !== '')
        ? process.env.SUPABASE_URL.trim()
        : FALLBACK_URL

  const supabaseAnonKey =
    (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY.trim() !== '')
      ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY.trim()
      : (process.env.SUPABASE_ANON_KEY && process.env.SUPABASE_ANON_KEY.trim() !== '')
        ? process.env.SUPABASE_ANON_KEY.trim()
        : (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.trim() !== '')
          ? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.trim()
          : FALLBACK_KEY

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        supabaseResponse = NextResponse.next({
          request,
        })
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        )
      },
    },
  })

  // IMPORTANT: Avoid running code between createServerClient and supabase.auth.getUser().
  // Always use getUser() to securely validate the JWT on the server with Supabase Auth.
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const pathname = request.nextUrl.pathname
  const isProtectedPath = pathname.startsWith('/dashboard') || pathname.startsWith('/admin')
  const isAuthPath = pathname.startsWith('/login') || pathname.startsWith('/signup')

  // Redirect unauthenticated users from protected routes to login
  if (!user && isProtectedPath) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('redirectTo', pathname)
    return NextResponse.redirect(url)
  }

  // Redirect authenticated users away from auth pages to their intended destination (or home)
  if (user && isAuthPath) {
    const rawNext = request.nextUrl.searchParams.get('redirectTo') || '/'
    const safeNext = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/'
    const url = request.nextUrl.clone()
    const [nextPath, nextSearch] = safeNext.split('?')
    url.pathname = nextPath || '/'
    url.search = nextSearch ? `?${nextSearch}` : ''
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}
