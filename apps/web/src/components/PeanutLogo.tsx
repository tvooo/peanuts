import { useId } from "react";

/** The app icon at small sizes: "p." in white on a green tile, as public/favicon.svg */
export function PeanutLogo({ size }: { size: number }) {
  const gradient = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#33AC6F" />
          <stop offset="1" stopColor="#2C9460" />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="22.4" fill={`url(#${gradient})`} />
      <g transform="translate(50 50) scale(0.82) translate(-45.3 -50)" fill="#FFFFFF">
        <rect x="17" y="21" width="12" height="64" rx="6" />
        <circle cx="40" cy="44" r="17" fill="none" stroke="#FFFFFF" strokeWidth="12" />
        <circle cx="76" cy="59" r="8" />
      </g>
    </svg>
  );
}
