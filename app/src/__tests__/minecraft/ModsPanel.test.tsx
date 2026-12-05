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
  expect(screen.getByText("Doki Client")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Remove sodium-fabric-0.6" })).toBeNull();
  expect(screen.getByRole("button", { name: "Remove jei-1.21" })).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "jei-1.21" })).not.toBeChecked();
});

test("mod changes are locked while the game runs", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mc_list_mods" ? mods : cmd === "mc_search_mods" ? [{ project_id: "N", slug: "n", title: "Nuevo", description: "", icon_url: null, downloads: 1 }] : [],
  );
  render(<ModsPanel profile={profile()} running notify={() => {}} onChange={() => {}} />);
  expect(await screen.findByText(/Mods cannot be changed while the game is running/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove jei-1.21" })).toBeDisabled();
  expect(screen.getByRole("switch", { name: "jei-1.21" })).toBeDisabled();
  fireEvent.change(screen.getByRole("searchbox", { name: "Add mods" }), { target: { value: "nu" } });
  expect(await screen.findByRole("button", { name: "Add" })).toBeDisabled();
});

test("search_is_debounced", async () => {
  vi.useFakeTimers();
  render(<ModsPanel profile={profile()} running={false} notify={() => {}} onChange={() => {}} />);
  await act(async () => {});
  const box = screen.getByRole("searchbox", { name: "Add mods" });
  fireEvent.change(box, { target: { value: "s" } });
  await act(async () => vi.advanceTimersByTime(200));
  fireEvent.change(box, { target: { value: "sod" } });
  await act(async () => vi.advanceTimersByTime(299));
  const searches = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === "mc_search_mods");
  expect(searches()).toHaveLength(0);
  await act(async () => vi.advanceTimersByTime(1));
  expect(searches()).toEqual([["mc_search_mods", { id: "p1", query: "sod", offset: 0 }]]);
});
