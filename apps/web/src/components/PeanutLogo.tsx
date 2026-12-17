import { useId } from "react";

/** The app icon: a white peanut on a green tile, as public/favicon.svg */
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
      <path
        transform="translate(50 50) rotate(-30) scale(0.72)"
        d="M -39.5 0 C -39.5 -9.53 -31.78 -17.25 -22.25 -17.25 C -11.12 -17.25 -11.12 -12.5 0 -12.5 C 11.13 -12.5 11.13 -17.25 22.25 -17.25 C 31.78 -17.25 39.5 -9.53 39.5 0 C 39.5 9.53 31.78 17.25 22.25 17.25 C 11.13 17.25 11.13 12.5 0 12.5 C -11.12 12.5 -11.12 17.25 -22.25 17.25 C -31.78 17.25 -39.5 9.53 -39.5 0 Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
