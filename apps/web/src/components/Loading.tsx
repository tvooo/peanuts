import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/** Says what's loading: over the page, or as the page */
export function Loading({ text, overlay = false }: { text: string; overlay?: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center justify-center gap-3 text-sm text-ink-muted",
        overlay ? "fixed inset-0 z-50 bg-ground/80" : "min-h-screen bg-ground"
      )}
    >
      <LoaderCircle size={20} className="animate-spin" />
      {text}
    </div>
  );
}
