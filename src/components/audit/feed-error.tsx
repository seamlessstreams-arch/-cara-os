import { AlertTriangle } from "lucide-react";

/** An audit list that couldn't be opened says so. An empty one would claim that
 *  nothing had happened. */
export function FeedError({ error }: { error: Error }) {
  return (
    <p role="alert" className="flex items-start gap-2 px-5 py-6 text-xs text-red-800">
      <AlertTriangle className="h-4 w-4 shrink-0" /> {error.message}
    </p>
  );
}
