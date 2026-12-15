import { useLayoutEffect, useRef, type ReactNode } from "react";
import { t } from "../i18n";

export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="sov-panel" aria-label={title}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}
      onCancel={onClose}>
      <div className="panel-inner">
        <button className="panel-close" aria-label={t("Close")} onClick={onClose}>×</button>
        {children}
      </div>
    </dialog>
  );
}
