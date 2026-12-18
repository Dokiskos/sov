import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ProfileList } from "../../components/minecraft/ProfileList";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));

const list = [
  profile({ id: "pa", name: "SOV 26.3", kind: "doki_client" }),
  profile({ id: "pb", name: "Pure FPS", kind: "rust", mc_version: "26.3", loader: "vanilla", mod_count: 0 }),
  profile({ id: "pc", name: "Survival" }),
];

function renderList(over: Partial<Parameters<typeof ProfileList>[0]> = {}) {
  return render(
    <ProfileList profiles={list} selectedId="pa" progress={{}} onSelect={() => {}} onNew={() => {}} onRetry={() => {}} {...over} />,
  );
}

const openVersions = () => fireEvent.click(screen.getByRole("button", { name: "Versions" }));

test("groups_doki_and_mine", () => {
  renderList();
  openVersions();
  expect(screen.getByRole("button", { name: "+ New profile" })).toBeInTheDocument();
  const doki = screen.getByRole("group", { name: "SOV" });
  const mine = screen.getByRole("group", { name: "My profiles" });
  expect(within(doki).getByText("SOV 26.3")).toBeInTheDocument();
  expect(within(doki).queryByText("Survival")).toBeNull();
  expect(within(mine).getByText("Survival")).toBeInTheDocument();
  expect(within(mine).getByText("Pure FPS")).toBeInTheDocument();
  expect(within(mine).getByText("Fabric · 12 mods")).toBeInTheDocument();
});

test("rust_subtitle_is_orange_and_named_rust", () => {
  renderList();
  openVersions();
  const sub = screen.getByText("Rust engine · 26.3");
  expect(sub).toHaveClass("mc-sub-rust");
});

test("installing shows progress, error shows retry", () => {
  const onRetry = vi.fn();
  renderList({
    profiles: [profile({ id: "pi", name: "Kurulan", installing: true }), profile({ id: "pe", name: "Bozuk", error: "network error" })],
    progress: { pi: 40 },
    onRetry,
  });
  openVersions();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
  screen.getByRole("button", { name: "Retry" }).click();
  expect(onRetry).toHaveBeenCalledWith("pe");
});

test("home shows the four most recent profiles; View all opens Versions", () => {
  const many = ["a", "b", "c", "d", "e"].map((id, i) => profile({ id, name: `Pack ${id}`, last_played: 100 + i }));
  renderList({ profiles: many });
  expect(screen.getByRole("heading", { name: "Pack e" })).toBeInTheDocument(); // hero: last played
  expect(screen.queryByRole("button", { name: "Pack a" })).toBeNull();
  expect(screen.getByRole("button", { name: "Pack b" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View all" }));
  expect(screen.getByRole("button", { name: "Pack a" })).toBeInTheDocument();
});

test("versions search and filters narrow the list", () => {
  renderList({ profiles: [...list, profile({ id: "pd", name: "Create", kind: "custom", from_modpack: "Create", mc_version: "1.20.1", loader: "forge" })] });
  openVersions();
  fireEvent.click(screen.getByRole("button", { name: "Modpacks" }));
  expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Survival" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search profiles" }), { target: { value: "1.20" } });
  expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "SOV 26.3" })).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search profiles" }), { target: { value: "zzz" } });
  expect(screen.getByRole("status")).toHaveTextContent("No profiles match");
});

test("View all clears filters; never played profile has no Continue label", () => {
  renderList({ nav: { view: "home", query: "zzz", filter: "sov" }, onNav: vi.fn() });
  expect(screen.getByText("Minecraft · Java Edition")).toBeInTheDocument();
  expect(screen.queryByText("Continue playing")).toBeNull();
  const onNav = vi.fn();
  renderList({ nav: { view: "home", query: "zzz", filter: "sov" }, onNav });
  fireEvent.click(screen.getAllByRole("button", { name: "View all" })[1]);
  expect(onNav).toHaveBeenCalledWith({ view: "versions", query: "", filter: "all" });
});

test("empty state has one new-profile button and keeps browse reachable", () => {
  const onPacks = vi.fn();
  renderList({ profiles: [], onPacks, onJoin: () => {} });
  expect(screen.queryByRole("button", { name: "Versions" })).toBeNull();
  expect(screen.getByRole("button", { name: "Join server" })).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "+ New profile" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Browse modpacks" }));
  expect(onPacks).toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Wardrobe" })).toBeNull();
});
