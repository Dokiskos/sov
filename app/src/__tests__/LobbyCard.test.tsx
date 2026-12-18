import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { LobbyCard } from "../components/FriendsPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const me = "a".repeat(16);
const bob = "b".repeat(16);
const lobby = (status: "open" | "started" | "closed", extra = {}) => ({
  id: "c".repeat(16),
  game: "Terraria",
  status,
  host: { id: me, name: "Doki" },
  members: [{ id: me, name: "Doki" }, { id: bob, name: "Bob" }],
  you_in: true,
  you_host: true,
  max: 10,
  ...extra,
});
const games = [{ id: "steam:105600", name: "Terraria", source: "steam", art: {} } as never];
const reads = () => vi.mocked(invoke).mock.calls.filter((c) => c[0] === "lobby" && (c[1] as { action: string }).action === "");
const launches = () => vi.mocked(invoke).mock.calls.filter((c) => c[0] === "launch_game");
const flush = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const view = () => render(<LobbyCard id={"c".repeat(16)} games={games} notify={() => {}} />);

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockReset();
});
afterEach(() => vi.useRealTimers());

test("a failed first read keeps retrying on the normal interval and announces reconnecting", async () => {
  let n = 0;
  vi.mocked(invoke).mockImplementation(async () => {
    if (n++ < 2) throw "network down";
    return lobby("open");
  });
  view();
  await flush();
  expect(screen.getByRole("status")).toHaveTextContent("Reconnecting…");
  await flush(4000);
  expect(reads()).toHaveLength(2);
  expect(screen.getByRole("status")).toBeInTheDocument();
  await flush(4000);
  expect(screen.getByText("Terraria")).toBeInTheDocument();
  expect(screen.queryByRole("status")).toBeNull();
  await flush(4000);
  expect(reads()).toHaveLength(4); // still polling while open
  expect(launches()).toHaveLength(0);
});

test("a transient error later keeps the current lobby and recovers", async () => {
  let fail = false;
  vi.mocked(invoke).mockImplementation(async () => {
    if (fail) throw "timeout";
    return lobby("open");
  });
  view();
  await flush();
  fail = true;
  await flush(4000);
  expect(screen.getByText("Terraria")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Reconnecting…");
  fail = false;
  await flush(4000);
  expect(screen.queryByRole("status")).toBeNull();
});

test("'No such lobby' is terminal and stops polling", async () => {
  vi.mocked(invoke).mockRejectedValue("No such lobby");
  view();
  await flush();
  expect(screen.getByText("This lobby has ended")).toBeInTheDocument();
  await flush(12000);
  expect(reads()).toHaveLength(1);
});

test("an initially started or closed lobby never auto-launches and stops polling", async () => {
  vi.mocked(invoke).mockResolvedValue(lobby("started"));
  view();
  await flush(12000);
  expect(reads()).toHaveLength(1);
  expect(launches()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
});

test("open -> started while joined launches exactly once, even with a late stale read", async () => {
  let status: "open" | "started" = "open";
  let release: (() => void) | undefined;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as { action?: string };
    if (cmd === "launch_game") return undefined;
    if (a.action === "start") {
      status = "started";
      return lobby("started");
    }
    if (a.action === "") {
      const snapshot = lobby(status);
      if (release === undefined && status === "open" && stall) await new Promise<void>((r) => (release = r)); // read issued before the action, answered after it
      return snapshot;
    }
    return lobby(status);
  });
  let stall = false;
  view();
  await flush();
  stall = true;
  await flush(4000); // a poll is now in flight and stuck
  expect(reads()).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await flush();
  expect(launches()).toHaveLength(1);
  release?.();
  await flush(12000);
  expect(launches()).toHaveLength(1); // the stale "open" did not re-arm the launch
  expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
  expect(reads()).toHaveLength(2);
});

test("reads never overlap, and nothing runs after unmount", async () => {
  let inflight = 0;
  let max = 0;
  vi.mocked(invoke).mockImplementation(async () => {
    max = Math.max(max, ++inflight);
    await new Promise((r) => setTimeout(r, 6000)); // slower than the poll interval
    inflight--;
    return lobby("open");
  });
  const { unmount } = view();
  await flush(30000);
  expect(max).toBe(1);
  unmount();
  const n = vi.mocked(invoke).mock.calls.length;
  await flush(30000);
  expect(vi.mocked(invoke).mock.calls.length).toBe(n);
});

test("the Turkish table has the reconnecting text", async () => {
  localStorage.setItem("sovereign-lang", "tr");
  vi.resetModules();
  const m = await import("../i18n");
  expect(m.t("Reconnecting…")).toBe("Yeniden bağlanıyor…");
  localStorage.clear();
});
