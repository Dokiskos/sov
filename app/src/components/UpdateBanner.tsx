import { updateApply, updateLater } from "../api";
import { useUpdateStatus } from "../update";
import type { Notify } from "./Toast";

/** Offers a downloaded update; "Later" leaves it to be installed when the app quits. */
export function UpdateBanner({ notify }: { notify: Notify }) {
  const status = useUpdateStatus();
  // The backend keeps "ready" while the update is good and remembers "Later" for the session.
  if (status?.state !== "ready" || !status.version || status.dismissed) return null;
  const version = status.version;
  return (
    <div className="update-banner" role="status">
      <span>Sovereign Client {version} is ready</span>
      <button className="btn-primary" onClick={() => updateApply().catch((e) => notify(String(e)))}>
        Restart to update
      </button>
      <button className="btn" onClick={() => updateLater(version).catch((e) => notify(String(e)))}>
        Later
      </button>
    </div>
  );
}
