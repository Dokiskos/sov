import { beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import App from "../../App";
import { MinecraftPage } from "../../components/minecraft/MinecraftPage";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));

const mod = (file_name: string, project_id: string) => ({ project_id, version_id: "v", file_name, sha512: "", enabled: true, bundled: false });
// The wrong candidate first: a plain "contains" match would pick it.
const mods = [mod("reeses-sodium-options-1.8.jar", "Bh37bMuy"), mod("sodium-fabric-0.6.jar", "AANobbMI")];
const crash = { id: "p1", description: "Rendering overlay", suspects: ["Sodium"] };

let takes: unknown[];
beforeEach(() => {
  takes = [crash];
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    switch (cmd) {
      case "mc_take_crash":
        return takes.shift() ?? null;
      case "mc_profiles":
        return [profile()];
      case "mc_list_mods":
        return mods;
      case "game_status":
        return { running: null, last_played: null };
      case "get_profile":
        throw new Error("yok");
      default:
        return [];
    }
  });
});

const takeCalls = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "mc_take_crash");

test("a crash reported before the window was rebuilt opens the Minecraft page", async () => {
  render(<App />);
  expect(await screen.findByText("Oyun çöktü")).toBeInTheDocument();
  expect(screen.getByText("Rendering overlay")).toBeInTheDocument();
  expect(takeCalls()).toHaveLength(1);
});

test("disable button names the mod whose file starts with the suspect", async () => {
  render(<MinecraftPage running={null} onLaunched={() => {}} notify={() => {}} initialCrash={crash} />);
  expect(await screen.findByRole("button", { name: "Kapat: sodium-fabric-0.6.jar" })).toBeInTheDocument();
  expect(takeCalls()).toHaveLength(0);
});

test("delete confirmation says worlds are deleted too", async () => {
  vi.mocked(ask).mockResolvedValue(false);
  render(<MinecraftPage running={null} onLaunched={() => {}} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Diğer seçenekler" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Sil" }));
  await vi.waitFor(() => expect(ask).toHaveBeenCalled());
  expect(vi.mocked(ask).mock.calls[0][0]).toMatch(/dünyalar dahil/);
});

/** mc_launch fails with launcher_missing once; mc_install_launcher returns `install`. */
function missingLauncher(install: () => Promise<unknown>) {
  takes = []; // no crash box (it is an alert too)
  const base = vi.mocked(invoke).getMockImplementation()!;
  let launches = 0;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "mc_launch") {
      if (launches++ === 0) throw "launcher_missing";
      return;
    }
    if (cmd === "mc_install_launcher") return install();
    return base(cmd, args);
  });
}
const launchCalls = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "mc_launch");

test("missing launcher asks to install it, then launches the same profile", async () => {
  missingLauncher(async () => {});
  const notify = vi.fn();
  const onLaunched = vi.fn();
  render(<MinecraftPage running={null} onLaunched={onLaunched} notify={notify} />);
  fireEvent.click(await screen.findByRole("button", { name: "OYNA" }));
  const dialog = await screen.findByRole("dialog", { name: "Minecraft Launcher kurulu değil" });
  expect(dialog).toHaveTextContent("Kurarak Minecraft Launcher'ın Microsoft lisans koşullarını kabul etmiş olursun.");
  expect(notify).not.toHaveBeenCalledWith("launcher_missing");
  expect(invoke).not.toHaveBeenCalledWith("mc_install_launcher");

  fireEvent.click(within(dialog).getByRole("button", { name: "Kur" }));
  await vi.waitFor(() => expect(onLaunched).toHaveBeenCalledWith("p1"));
  expect(invoke).toHaveBeenCalledWith("mc_install_launcher");
  expect(launchCalls()).toEqual([["mc_launch", { id: "p1" }], ["mc_launch", { id: "p1" }]]);
  expect(notify).toHaveBeenCalledWith("Launcher kuruldu. İlk açılışta Microsoft hesabınla giriş yap.", "info");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("install shows progress, then its error; Vazgeç closes", async () => {
  let fail: (e: string) => void = () => {};
  missingLauncher(() => new Promise((_, reject) => (fail = reject)));
  render(<MinecraftPage running={null} onLaunched={() => {}} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "OYNA" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Kur" }));
  expect(await screen.findByText("Minecraft Launcher kuruluyor…")).toBeInTheDocument();
  await act(async () => fail("Kurulum başarısız oldu (çıkış kodu 0x1)"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Kurulum başarısız oldu (çıkış kodu 0x1)");
  expect(launchCalls()).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Vazgeç" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("ambiguous suspect shows no disable button", async () => {
  mods.push(mod("sodium-extra-0.5.jar", "PtjYWJkn"));
  try {
    render(<MinecraftPage running={null} onLaunched={() => {}} notify={() => {}} initialCrash={crash} />);
    await screen.findByText("Oyun çöktü");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("mc_list_mods", { id: "p1" }));
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /^Kapat: / })).toBeNull();
  } finally {
    mods.pop();
  }
});
