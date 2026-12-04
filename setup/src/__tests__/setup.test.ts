import { beforeEach, expect, test, vi } from "vitest";

const listeners: Record<string, (e: { payload: unknown }) => void> = {};
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
    listeners[name] = cb;
    return () => {};
  },
}));

import { start } from "../main";

const info = (mode: "install" | "uninstall") => ({
  version: "0.2.1",
  size_mb: 12.4,
  default_dir: "C:\\Users\\Çağrı\\AppData\\Local\\Doki Launcher",
  mode,
  installed_dir: null,
});

let root: HTMLElement;
beforeEach(() => {
  invoke.mockReset();
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app")!;
});

const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);

test("shows install screen by default", async () => {
  invoke.mockResolvedValueOnce(info("install"));
  await start(root);
  expect(root.textContent).toContain("Sürüm 0.2.1 · 12 MB");
  expect(root.textContent).toContain("Masaüstüne kısayol ekle");
  expect(root.querySelector<HTMLInputElement>("#desktop")!.checked).toBe(true);
  expect(button("KUR")).toBeTruthy();
  expect(root.textContent).toContain("Konum: C:\\Users\\Çağrı\\AppData\\Local\\Doki Launcher");
});

test("uninstall mode shows remove screen", async () => {
  invoke.mockResolvedValueOnce(info("uninstall"));
  await start(root);
  expect(root.textContent).toContain("Doki Launcher kaldırılsın mı?");
  expect(root.querySelector<HTMLInputElement>("#wipe")!.checked).toBe(false);
  expect(button("KUR")).toBeUndefined();

  invoke.mockResolvedValueOnce(undefined);
  button("KALDIR")!.click();
  await vi.waitFor(() => expect(root.textContent).toContain("Kaldırıldı"));
  expect(invoke).toHaveBeenLastCalledWith("run_uninstall", { args: { delete_user_data: false } });
  expect(button("KAPAT")).toBeTruthy();
});

test("progress event updates bar", async () => {
  invoke.mockResolvedValueOnce(info("install")).mockResolvedValueOnce(undefined);
  await start(root);
  button("KUR")!.click();
  expect(invoke).toHaveBeenLastCalledWith("run_install", {
    args: { dir: "C:\\Users\\Çağrı\\AppData\\Local\\Doki Launcher", desktop: true },
  });
  expect(root.textContent).toContain("Kuruluyor…");
  expect(root.querySelector<HTMLButtonElement>(".x")!.disabled).toBe(true);

  listeners["setup-progress"]({ payload: { step: "copying", percent: 64 } });
  expect(root.querySelector<HTMLElement>(".bar i")!.style.width).toBe("64%");
  expect(root.textContent).toContain("Dosyalar kopyalanıyor");
  expect(root.textContent).toContain("%64");

  listeners["setup-progress"]({ payload: { step: "done", percent: 100 } });
  await vi.waitFor(() => expect(root.textContent).toContain("Kurulum tamamlandı"), { timeout: 2500 });
  expect(root.textContent).toContain("✓ Hazır");
  expect(button("BAŞLAT")).toBeTruthy();
});

test("error shows retry", async () => {
  invoke.mockResolvedValue(undefined);
  invoke.mockResolvedValueOnce(info("install"));
  await start(root);
  button("KUR")!.click();
  listeners["setup-error"]({ payload: "Doki Launcher açık. Kapatıp tekrar dene." });
  expect(root.textContent).toContain("Doki Launcher açık. Kapatıp tekrar dene.");
  expect(root.querySelector<HTMLButtonElement>(".x")!.disabled).toBe(false);

  button("Tekrar dene")!.click();
  expect(invoke).toHaveBeenLastCalledWith("run_install", expect.anything());
  expect(root.textContent).toContain("Kuruluyor…");
});
