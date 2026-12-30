export default function AdminLoading() {
  return (
    <section aria-busy="true" aria-label="Loading page" className="animate-in fade-in duration-150">
      {/* Header skeleton */}
      <div className="mb-5 space-y-2">
        <div className="h-8 w-44 rounded-lg bg-[#e7e4dd] animate-pulse" />
        <div className="h-4 w-80 max-w-full rounded bg-[#eeece5] animate-pulse" />
      </div>

      {/* KPI row skeleton */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-[18px]">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] space-y-2">
            <div className="h-3 w-24 rounded bg-[#eeece5] animate-pulse" />
            <div className="h-7 w-16 rounded bg-[#e7e4dd] animate-pulse" />
            <div className="h-3 w-28 rounded bg-[#f4f2ec] animate-pulse" />
          </div>
        ))}
      </div>

      {/* Table / content card skeleton */}
      <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-5 space-y-3">
        <div className="h-4 w-40 rounded bg-[#e7e4dd] animate-pulse" />
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-9 w-full rounded bg-[#f4f2ec] animate-pulse" />
        ))}
      </div>
    </section>
  )
}
