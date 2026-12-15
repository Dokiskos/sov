import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { NewProfileModal } from "../../components/minecraft/NewProfileModal";
import type { OfflineReleases } from "../../api";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));

let releases: OfflineReleases;
beforeEach(() => {
  releases = { versions: ["1.21.4", "1.12.2", "1.8.9"], source: "live", installed: [] };
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as Record<string, string>;
    if (cmd === "mc_versions")
      return a.kind === "doki_client"
        ? [{ mc: "26.3", available: false }, { mc: "1.21.1", available: true }]
        : [{ mc: "1.21.4", available: true }, { mc: "1.21.1", available: true }];
    if (cmd === "mc_loader_versions") return ["0.16.10", "0.16.9"];
    if (cmd === "mc_offline_releases") return releases;
    if (cmd === "mc_optional_mods") return [];
    if (cmd === "mc_create") return profile({ installing: true });
    return [];
  });
});

const renderModal = (over = {}) =>
  render(<NewProfileModal onClose={() => {}} onCreated={() => {}} notify={() => {}} {...over} />);

test("with an offline account From scratch lists every release, only Vanilla/Fabric, and stores no identity", async () => {
  renderModal({ player: "Player_1" });
  expect(screen.queryByRole("button", { name: "Offline" })).toBeNull(); // no per-profile account choice
  fireEvent.click(screen.getByRole("button", { name: /Custom/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(screen.getByRole("button", { name: /From scratch/ }));
  expect(await screen.findByRole("option", { name: "1.12.2" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Forge" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Minecraft"), { target: { value: "1.12.2" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Create" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("mc_create", { req: {
    name: "", kind: "custom", source: "scratch", mc: "1.12.2", loader: "vanilla",
  } }));
  expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "mc_versions")).toBe(false);
});

async function openScratch() {
  renderModal({ player: "Player_1" });
  fireEvent.click(screen.getByRole("button", { name: /Custom/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(screen.getByRole("button", { name: /From scratch/ }));
  await screen.findByRole("option", { name: "1.8.9" });
}

test("offline 1.8.9 defaults to Vanilla, Fabric is disabled before 1.14 and the profile can be created", async () => {
  await openScratch();
  fireEvent.change(screen.getByLabelText("Minecraft"), { target: { value: "1.8.9" } });
  expect(screen.getByRole("option", { name: "Fabric" })).toBeDisabled();
  expect(screen.getByLabelText("Loader")).toHaveValue("vanilla");
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("mc_create", { req: {
    name: "", kind: "custom", source: "scratch", mc: "1.8.9", loader: "vanilla",
  } }));
});

test("without Mojang's manifest the cached list is shown with a notice", async () => {
  releases = { ...releases, source: "cache" };
  await openScratch();
  expect(screen.getByRole("status")).toHaveTextContent("Showing the last saved list");
});

test("with only installed versions Fabric uses the installed loader and no network lookup", async () => {
  releases = { versions: ["1.21.4"], source: "installed", installed: [{ mc: "1.21.4", loader_version: "0.15.0" }] };
  renderModal({ player: "Player_1" });
  fireEvent.click(screen.getByRole("button", { name: /Custom/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(screen.getByRole("button", { name: /From scratch/ }));
  expect(await screen.findByRole("status")).toHaveTextContent("only the versions installed on this PC");
  await waitFor(() => expect(screen.getByLabelText("Loader")).toHaveValue("fabric")); // Vanilla is not on disk
  await waitFor(() => expect(screen.getByLabelText("Loader version")).toHaveValue("0.15.0"));
  expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "mc_loader_versions")).toBe(false);
});

test("with no versions at all the instructions say what to do", async () => {
  releases = { versions: [], source: "installed", installed: [] };
  renderModal({ player: "Player_1" });
  fireEvent.click(screen.getByRole("button", { name: /Custom/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(screen.getByRole("button", { name: /From scratch/ }));
  expect(await screen.findByRole("status")).toHaveTextContent("Connect to the internet once");
  expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
});

test("a Microsoft account keeps the normal version list", async () => {
  renderModal({ player: null });
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(await screen.findByRole("button", { name: "1.21.1" }));
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(invoke).toHaveBeenCalledWith("mc_create", { req: { kind: "doki_client", name: "", mc: "1.21.1", optional_mods: [], source: "doki" } });
  expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "mc_offline_releases")).toBe(false);
});

test("rust_is_disabled_coming_soon", async () => {
  renderModal();
  const rust = screen.getByRole("button", { name: /Rust/ });
  expect(rust).toBeDisabled();
  expect(rust).toHaveTextContent("coming soon");
});

test("curseforge lists local instances and creates from the chosen one", async () => {
  const inst = { name: "Vulkan Optimization", dir: "C:\cf\Vulkan Optimization", mc: "26.3", loader: "fabric", loader_version: "0.20.1", mods: 27, thumb: null };
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => (cmd === "mc_cf_instances" ? [inst] : base(cmd, args)));
  renderModal();
  fireEvent.click(screen.getByRole("button", { name: /Custom/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(screen.getByRole("button", { name: /CurseForge/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Vulkan Optimization/ }));
  expect(screen.getByText("Fabric · 26.3 · 27 mods")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("mc_create", { req: { name: "", kind: "custom", source: "curseforge", cf_instance: inst.dir } }),
  );
});

test("a modrinth modpack is created at the version picked, the newest by default", async () => {
  const hit = { project_id: "PackId1", slug: "p", title: "Fabulously Optimized", description: "", icon_url: null, downloads: 9, author: "a", featured_gallery: null };
  const v = (id: string, num: string, type = "release") => ({ id, name: num, version_number: num, version_type: type, game_versions: ["1.21.1"], loaders: ["fabric"], date_published: "", downloads: 1 });
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) =>
    cmd === "mc_search_packs" ? [hit] : cmd === "mc_pack_versions" ? [v("new1", "6.1", "beta"), v("old1", "6.0")] : base(cmd, args),
  );
  renderModal();
  fireEvent.click(screen.getByRole("button", { name: /Custom/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(screen.getByRole("button", { name: /Modrinth/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Fabulously Optimized/ }));
  const pick = await screen.findByRole("combobox", { name: "Fabulously Optimized version" });
  await waitFor(() => expect(pick).toHaveValue("new1"));
  expect(screen.getByRole("option", { name: /6\.1 · 1\.21\.1 · Fabric · Beta \(newest\)/ })).toBeInTheDocument();
  fireEvent.change(pick, { target: { value: "old1" } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("mc_create", { req: { name: "", kind: "custom", source: "modrinth_pack", pack_project_id: "PackId1", pack_version_id: "old1" } }),
  );
});

const openDoki = () => {
  renderModal();
  fireEvent.click(screen.getByRole("button", { name: /SOV/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
};

test("untested_doki_versions_in_collapsed_section", async () => {
  openDoki();
  expect(await screen.findByRole("button", { name: "1.21.1" })).toBeEnabled();
  const details = screen.getByText("Untested versions").closest("details")!;
  expect(details.open).toBe(false);
  expect(screen.getByRole("button", { name: /26\.3/, hidden: true })).toBeEnabled();
  fireEvent.click(screen.getByText("Untested versions"));
  expect(details.open).toBe(true);
  expect(screen.getByRole("button", { name: /26\.3/ })).toBeVisible();
  expect(screen.getByText(/the game may not start or may crash/)).toBeVisible();
  expect(screen.queryByText("coming soon")).toBeNull();
});

test("untested_doki_version_creates_with_doki_source", async () => {
  openDoki();
  await screen.findByRole("button", { name: "1.21.1" });
  fireEvent.click(screen.getByText("Untested versions"));
  fireEvent.click(screen.getByRole("button", { name: /26\.3/ }));
  expect(screen.getByRole("button", { name: /26\.3/ })).toHaveTextContent("untested");
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("mc_create", { req: expect.objectContaining({ source: "doki", mc: "26.3" }) }),
  );
});

test("untested_section_hidden_when_all_verified", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mc_versions" ? [{ mc: "1.21.1", available: true }] : [],
  );
  openDoki();
  await screen.findByRole("button", { name: "1.21.1" });
  expect(screen.queryByText("Untested versions")).toBeNull();
});

test("no_verified_versions_shows_hint", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mc_versions" ? [{ mc: "26.3", available: false }] : [],
  );
  openDoki();
  expect(await screen.findByText("No verified versions")).toBeInTheDocument();
});

test("scratch_sends_create_req", async () => {
  const onCreated = vi.fn();
  renderModal({ onCreated });
  fireEvent.click(screen.getByRole("button", { name: /Custom/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(screen.getByRole("button", { name: /From scratch/ }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Survival" } });
  const mc = screen.getByLabelText("Minecraft");
  await screen.findByRole("option", { name: "1.21.1" });
  fireEvent.change(mc, { target: { value: "1.21.1" } });
  fireEvent.change(screen.getByLabelText("Loader"), { target: { value: "fabric" } });
  await screen.findByRole("option", { name: "0.16.10" });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(onCreated).toHaveBeenCalled());
  expect(invoke).toHaveBeenCalledWith("mc_create", {
    req: expect.objectContaining({ name: "Survival", kind: "custom", source: "scratch", mc: "1.21.1", loader: "fabric", loader_version: "0.16.10" }),
  });
});

test("direct modpack browsing narrows the install choices to matching releases", async () => {
  const base = vi.mocked(invoke).getMockImplementation()!;
  const version = { name: "Release", version_type: "release", loaders: ["fabric"], game_versions: ["1.21.1"] };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "mc_search_packs") return [{ project_id: "Pack1", title: "Sky pack", downloads: 12 }];
    if (cmd === "mc_pack_versions") return [
      { ...version, id: "wrong-loader", loaders: ["forge"] },
      { ...version, id: "wrong-mc", game_versions: ["1.21.4"] },
      { ...version, id: "match" },
    ];
    return base(cmd, args);
  });
  renderModal({ browsePacks: true });
  fireEvent.change(screen.getByLabelText("Loader"), { target: { value: "fabric" } });
  fireEvent.change(await screen.findByLabelText("Game version"), { target: { value: "1.21.1" } });
  fireEvent.click(await screen.findByRole("button", { name: "Sky pack" }));
  const versions = await screen.findByLabelText("Sky pack version");
  await waitFor(() => expect(versions).toHaveValue("match"));
  expect(versions.children).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(invoke).toHaveBeenCalledWith("mc_create", { req: expect.objectContaining({ pack_version_id: "match" }) });
});
