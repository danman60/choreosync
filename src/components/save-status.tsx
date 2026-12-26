import { Check } from "lucide-react";

export type SaveState = { status: "saving" | "saved" } | { status: "failed"; message: string };

export function SaveStatus({ state }: { state?: SaveState }) {
  return (
    <span role="status" className="inline-flex items-center justify-center gap-1 text-xs font-medium text-gray-600 empty:hidden">
      {state?.status === "saving" && "Saving…"}
      {state?.status === "saved" && (
        <span className="inline-flex items-center gap-1 text-green-700">
          <Check size={14} aria-hidden /> Saved
        </span>
      )}
    </span>
  );
}
