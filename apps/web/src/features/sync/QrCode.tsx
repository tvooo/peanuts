import { encode } from "uqr";
import { cn } from "@/lib/utils";

/** A QR code of `text`, with its quiet zone */
export function QrCode({ text, className }: { text: string; className?: string }) {
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  let path = "";
  data.forEach((row, y) => {
    row.forEach((on, x) => {
      if (on) path += `M${x} ${y}h1v1h-1z`;
    });
  });
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR code"
      className={cn("rounded-lg border border-line bg-surface text-ink", className)}
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}
