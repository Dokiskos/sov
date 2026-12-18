import { createPortal } from "react-dom";
import { t } from "../../i18n";

/** Payload of "mc-launch-progress" (what `mc_launch` is really doing), plus "done" set by the page. */
export interface LaunchInfo {
  id: string;
  stage: "checking" | "downloading" | "starting_offline" | "opening_launcher" | "done";
  done?: number;
  total?: number;
}

const LABEL = {
  checking: "Checking game files",
  downloading: "Downloading missing game files",
  starting_offline: "Starting the game",
  opening_launcher: "Opening the official launcher",
  done: "Launch started",
} as const;

/** Top-right launch progress. The bar is determinate only when the backend sent a real done/total. */
export function LaunchToast({ info, name }: { info: LaunchInfo; name: string }) {
  const known = info.stage === "downloading" && !!info.total;
  const done = info.stage === "done";
  const percent = known ? Math.round((info.done! / info.total!) * 100) : done ? 100 : undefined;
  const label = t(LABEL[info.stage]) + (known ? ` · ${info.done}/${info.total}` : "");
  return createPortal(
    <div className={`mc-launch-toast${done ? " done" : ""}`} role="status" aria-live="polite">
      <b title={name}>{t("Launching {name}", { name })}</b>
      <span>{label}</span>
      <div className={`mc-launch-bar${percent === undefined ? " indeterminate" : ""}`} role="progressbar" aria-label={t("Launch progress")}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={label}>
        <i style={percent === undefined ? undefined : { width: `${percent}%` }} />
      </div>
    </div>, document.body);
}
