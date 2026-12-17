/** The peanut of the app icon, in the current text colour */
export function PeanutMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <path
        transform="translate(50 50) rotate(-30)"
        d="M -39.5 0 C -39.5 -9.53 -31.78 -17.25 -22.25 -17.25 C -11.12 -17.25 -11.12 -12.5 0 -12.5 C 11.13 -12.5 11.13 -17.25 22.25 -17.25 C 31.78 -17.25 39.5 -9.53 39.5 0 C 39.5 9.53 31.78 17.25 22.25 17.25 C 11.13 17.25 11.13 12.5 0 12.5 C -11.12 12.5 -11.12 17.25 -22.25 17.25 C -31.78 17.25 -39.5 9.53 -39.5 0 Z"
        fill="currentColor"
      />
    </svg>
  );
}
