export function Santa({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden="true">
      {/* 帽子 */}
      <path d="M42 88C46 34 98 8 148 30c22 10 32 34 30 56l-16-4c-2-14-8-22-18-26 8 10 12 20 13 34Z" fill="#e3162f" />
      <path d="M42 88C46 34 98 8 148 30c-38-4-68 16-76 58Z" fill="#ff3f55" />
      <circle cx="171" cy="92" r="14" fill="#fff" />
      {/* 顔とひげ */}
      <ellipse cx="100" cy="112" rx="56" ry="42" fill="#ffd9bd" />
      <path d="M40 108c-8 46 22 84 60 84s68-38 60-84c-10 18-28 24-60 24s-50-6-60-24Z" fill="#fff" />
      <rect x="32" y="76" width="136" height="24" rx="12" fill="#fff" />
      <path d="M72 116q8-10 16 0M112 116q8-10 16 0" stroke="#3a2418" strokeWidth="5" strokeLinecap="round" fill="none" />
      <circle cx="66" cy="126" r="8" fill="#ff9d9d" opacity=".7" />
      <circle cx="134" cy="126" r="8" fill="#ff9d9d" opacity=".7" />
      <path d="M100 134c-10-10-32-6-38 6 14 6 30 6 38 0 8 6 24 6 38 0-6-12-28-16-38-6Z" fill="#f1f1f6" />
      <circle cx="100" cy="126" r="9" fill="#ff7b6b" />
      <path d="M84 150q16 20 32 0Z" fill="#b3122a" />
    </svg>
  );
}
