/** A refresh failed but older data is still on screen: keep it, and say it may be old. */
export function Stale({ onRetry, className = 'mb-3' }: { onRetry: () => void; className?: string }) {
  return <div role="alert" className={`flex flex-wrap items-center gap-2 rounded-[10px] bg-amber-soft px-3 py-2 text-[13px] font-semibold text-amber ${className}`}>Couldn't refresh. What you see may be out of date.<button type="button" className="ml-auto underline" onClick={onRetry}>Retry</button></div>;
}
