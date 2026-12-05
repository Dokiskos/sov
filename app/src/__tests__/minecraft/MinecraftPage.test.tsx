import { beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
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
