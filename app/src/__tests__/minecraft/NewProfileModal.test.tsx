import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { NewProfileModal } from "../../components/minecraft/NewProfileModal";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as Record<string, string>;
    if (cmd === "mc_versions")
      return a.kind === "doki_client"
        ? [{ mc: "26.3", available: false }, { mc: "1.21.1", available: true }]
        : [{ mc: "1.21.4", available: true }, { mc: "1.21.1", available: true }];
    if (cmd === "mc_loader_versions") return ["0.16.10", "0.16.9"];
    if (cmd === "mc_offline_versions") return [["26.3", "0.20.1"], ["1.20.1", null]];
    if (cmd === "mc_optional_mods") return [];
    if (cmd === "mc_create") return profile({ installing: true });
    return [];
  });
});

const renderModal = (over = {}) =>
  render(<NewProfileModal onClose={() => {}} onCreated={() => {}} notify={() => {}} {...over} />);

test("offline creation uses cached versions and requires a valid player name", async () => {
  renderModal();
  expect(screen.getByRole("button", { name: "Microsoft" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Offline" }));
  expect(await screen.findByRole("option", { name: "26.3 · Fabric 0.20.1" })).toBeInTheDocument();
  const create = screen.getByRole("button", { name: "Create" });
  const field = screen.getByLabelText("Player name");
  fireEvent.change(field, { target: { value: "Bad Name" } });
  expect(create).toBeDisabled();
  fireEvent.change(field, { target: { value: "Player_1" } });
  fireEvent.click(create);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("mc_create", { req: {
    kind: "custom", source: "scratch", name: "Player_1 · 26.3", offline_name: "Player_1",
    mc: "26.3", loader: "fabric", loader_version: "0.20.1",
  } }));
  expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "mc_versions" || cmd === "mc_loader_versions")).toBe(false);
});

test("switching back to Microsoft discards the offline identity from the request", async () => {
  renderModal();
  fireEvent.click(screen.getByRole("button", { name: "Offline" }));
  fireEvent.change(await screen.findByLabelText("Player name"), { target: { value: "Player_1" } });
  fireEvent.click(screen.getByRole("button", { name: "Microsoft" }));
  fireEvent.click(screen.getByRole("button", { name: "Next →" }));
  fireEvent.click(await screen.findByRole("button", { name: "1.21.1" }));
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(invoke).toHaveBeenCalledWith("mc_create", { req: { kind: "doki_client", name: "", mc: "1.21.1", optional_mods: [], source: "doki" } });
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
