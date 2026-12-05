import { useEffect, useState } from "react";
import { updateApply } from "../api";
import { useUpdateStatus } from "../update";
import type { Notify } from "./Toast";

/** Offers a downloaded update; "Later" leaves it to be installed when Doki quits. */
export function UpdateBanner({ notify }: { notify: Notify }) {
  const status = useUpdateStatus();
  // Kept once seen: a later periodic check flips the status but the update stays ready.
  const [ready, setReady] = useState<string | null>(null);
  const [later, setLater] = useState<string | null>(null);
  useEffect(() => {
    if (status?.state === "ready" && status.version) setReady(status.version);
  }, [status]);

  if (!ready || ready === later) return null;
  return (
    <div className="update-banner" role="status">
      <span>Doki {ready} is ready</span>
      <button className="btn-primary" onClick={() => updateApply().catch((e) => notify(String(e)))}>
        Restart to update
      </button>
      <button className="btn" onClick={() => setLater(ready)}>Later</button>
    </div>
  );
}
