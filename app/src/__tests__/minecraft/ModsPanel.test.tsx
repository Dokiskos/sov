import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { ModsPanel } from "../../components/minecraft/ModsPanel";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));

const mods = [
  { project_id: "AANobbMI", version_id: "v1", file_name: "sodium-fabric-0.6.jar", sha512: "", enabled: true, bundled: true },
  { project_id: "XyZ12345", version_id: "v2", file_name: "jei-1.21.jar", sha512: "", enabled: false, bundled: false },
];

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "mc_list_mods" ? mods : []));
});
afterEach(() => vi.useRealTimers());

test("bundled_mod_has_no_remove", async () => {
  render(<ModsPanel profile={profile()} running={false} notify={() => {}} onChange={() => {}} />);
  expect(await screen.findByText("sodium-fabric-0.6")).toBeInTheDocument();
  expect(screen.getByText("SOV")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Remove sodium-fabric-0.6" })).toBeNull();
  expect(screen.getByRole("button", { name: "Remove jei-1.21" })).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "jei-1.21" })).not.toBeChecked();
});

test("mod changes are locked while the game runs", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mc_list_mods" ? mods : cmd === "mc_search_mods" ? [{ project_id: "N", slug: "n", title: "Nuevo", description: "", icon_url: null, downloads: 1, author: "a", featured_gallery: null }] : [],
  );
  render(<ModsPanel profile={profile()} running notify={() => {}} onChange={() => {}} />);
  expect(await screen.findByText("Close the game to change mods.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove jei-1.21" })).toBeDisabled();
  expect(screen.getByRole("switch", { name: "jei-1.21" })).toBeDisabled();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search mods" }), { target: { value: "nu" } });
  expect(await screen.findByRole("button", { name: "Add" })).toBeDisabled();
});

test("search_is_debounced", async () => {
  vi.useFakeTimers();
  render(<ModsPanel profile={profile()} running={false} notify={() => {}} onChange={() => {}} />);
  await act(async () => {});
  const box = screen.getByRole("searchbox", { name: "Search mods" });
  fireEvent.change(box, { target: { value: "s" } });
  await act(async () => vi.advanceTimersByTime(200));
  fireEvent.change(box, { target: { value: "sod" } });
  await act(async () => vi.advanceTimersByTime(299));
  const searches = () =>
    vi.mocked(invoke).mock.calls.filter(([c, a]) => c === "mc_search_mods" && (a as { query: string }).query !== "");
  expect(searches()).toHaveLength(0);
  await act(async () => vi.advanceTimersByTime(1));
  expect(searches()).toEqual([["mc_search_mods", { id: "p1", kind: "mod", query: "sod", offset: 0 }]]);
});

test("shaders tab browses shaders, adds one and lists it as installed", async () => {
  const hit = { project_id: "S", slug: "c", title: "Complementary", description: "d", icon_url: null, downloads: 1200000, author: "EminGT", featured_gallery: null };
  const pack = { project_id: "S", kind: "shader", title: "Complementary", file_name: "c.zip" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "mc_list_mods") return mods;
    if (cmd === "mc_search_mods") return (args as { kind: string }).kind === "shader" ? [hit] : [];
    if (cmd === "mc_add_pack") return [pack];
    return [];
  });
  render(<ModsPanel profile={profile()} running notify={() => {}} onChange={() => {}} />);
  fireEvent.click(await screen.findByRole("radio", { name: "Shaders" }));
  expect(await screen.findByText("EminGT · 1.2M downloads")).toBeInTheDocument();
  // Packs can change while the game runs; only mod jars are locked.
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(await screen.findByRole("button", { name: "Installed" })).toBeDisabled();
  expect(vi.mocked(invoke)).toHaveBeenCalledWith("mc_add_pack", { id: "p1", kind: "shader", projectId: "S", title: "Complementary" });
  expect(screen.getByRole("button", { name: "Remove Complementary" })).toBeInTheDocument();
});

test("installed mods show their name and version; a mod's version can be changed or picked before adding", async () => {
  const versions = [
    { id: "v3", name: "JEI 3", version_number: "3.0", version_type: "beta", game_versions: ["1.21.1"], loaders: ["fabric"], date_published: "2026-12-01T00:00:00Z", downloads: 5 },
    { id: "v2", name: "JEI 2", version_number: "2.0", version_type: "release", game_versions: ["1.21.1"], loaders: ["fabric"], date_published: "2026-11-01T00:00:00Z", downloads: 9 },
  ];
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "mc_list_mods" || cmd === "mc_add_mod") return mods;
    if (cmd === "mc_mod_details") return [{ project_id: "XyZ12345", title: "Just Enough Items", icon_url: null, version_number: "2.0", version_type: "release" }];
    if (cmd === "mc_mod_versions") return versions;
    if (cmd === "mc_search_mods") return [{ project_id: "N", slug: "n", title: "Nuevo", description: "", icon_url: null, downloads: 1, author: "a", featured_gallery: null }];
    return [];
  });
  render(<ModsPanel profile={profile()} running={false} notify={() => {}} onChange={() => {}} />);
  expect(await screen.findByText("Just Enough Items")).toBeInTheDocument();
  expect(screen.getByText("2.0")).toBeInTheDocument();

  // change the installed one: the current version can't be picked again
  fireEvent.click(screen.getByRole("button", { name: "Change version" }));
  expect(await screen.findByText("Beta")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^2\.0/ })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /^3\.0/ }));
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("mc_add_mod", { id: profile().id, projectId: "XyZ12345", versionId: "v3" }));

  // pick a version of a search result before adding it
  fireEvent.click(await screen.findByRole("button", { name: "Pick a version of Nuevo" }));
  fireEvent.click(await screen.findByRole("button", { name: /^2\.0/ }));
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("mc_add_mod", { id: profile().id, projectId: "N", versionId: "v2" }));
});

test("folder action follows the selected content type and the installed list refreshes on return", async () => {
  render(<ModsPanel profile={profile()} running={false} notify={() => {}} onChange={() => {}} />);
  expect(await screen.findByText("sodium-fabric-0.6")).toBeInTheDocument();
  fireEvent.click(screen.getByTitle("Open folder"));
  expect(invoke).toHaveBeenCalledWith("mc_open_folder", { id: "p1", kind: "mod" });
  vi.mocked(invoke).mockImplementation(async () => []);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(screen.queryByText("sodium-fabric-0.6")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Shaders" }));
  fireEvent.click(screen.getByTitle("Open folder"));
  expect(invoke).toHaveBeenCalledWith("mc_open_folder", { id: "p1", kind: "shader" });
});

test("late pages cannot leak into a new category", async () => {
  let finish!: (items: unknown[]) => void;
  const late = new Promise<unknown[]>((resolve) => { finish = resolve; });
  const hit = (title: string) => ({ title, project_id: title, description: "", downloads: 1 });
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd !== "mc_search_mods") return [];
    const { offset, filters } = args as { offset: number; filters?: { category: string } };
    if (offset) return late;
    return filters?.category ? [hit("Filtered")] : Array.from({ length: 20 }, (_, i) => hit("Page " + i));
  });
  render(<ModsPanel profile={profile()} running={false} notify={() => {}} onChange={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
  fireEvent.click(screen.getByRole("button", { name: "Optimization" }));
  expect(await screen.findByText("Filtered")).toBeInTheDocument();
  await act(async () => finish([hit("Stale")]));
  expect(screen.queryByText("Stale")).toBeNull();
  expect(invoke).toHaveBeenCalledWith("mc_search_mods", { id: "p1", kind: "mod", offset: 0, query: "", filters: { category: "optimization" } });
});

test("a mod check shows dependency warnings and installs the reported version only on click", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "mc_check_mods") return {
      warnings: [{ project: "XyZ12345", kind: "required", related: "AANobbMI" }],
      updates: [{ project: "XyZ12345", version: "vNext", number: "3.0" }],
    };
    if (cmd === "mc_list_mods" || cmd === "mc_add_mod") return mods.map((m) => ({...m, enabled: true}));
    return [];
  });
  render(<ModsPanel profile={profile()} running={false} notify={() => {}} onChange={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Check mods" }));
  expect(await screen.findByText(/Requires sodium-fabric/)).toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalledWith("mc_add_mod", expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Update" }));
  expect(invoke).toHaveBeenCalledWith("mc_add_mod", { id: "p1", projectId: "XyZ12345", versionId: "vNext" });
});
