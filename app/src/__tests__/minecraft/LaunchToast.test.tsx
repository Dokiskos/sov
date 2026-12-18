import { beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MinecraftPage } from "../../components/minecraft/MinecraftPage";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));

const handlers: Record<string, (e: { payload: unknown }) => void> = {};
let finish: (v?: unknown) => void;
let fail: (e: string) => void;

beforeEach(() => {
  vi.mocked(listen).mockImplementation((async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers[name] = cb;
    return () => {};
  }) as never);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "mc_profiles") return [profile()];
    if (cmd === "mc_launch") return new Promise((res, rej) => { finish = res; fail = rej; });
    if (cmd === "mc_take_crash") return null;
    return [];
  });
});

async function play() {
  render(<MinecraftPage running={null} onLaunched={() => {}} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Survival" }));
  fireEvent.click(await screen.findByRole("button", { name: "PLAY" }));
}
const emit = (payload: unknown) => act(async () => handlers["mc-launch-progress"]({ payload }));

test("the toast follows the real stages: indeterminate until a real ratio arrives, then a short success", async () => {
  await play();
  const bar = await screen.findByRole("progressbar", { name: "Launch progress" });
  expect(bar).not.toHaveAttribute("aria-valuenow"); // nothing measured yet
  expect(screen.getByRole("status")).toHaveTextContent("Checking game files");

  await emit({ id: "p1", stage: "downloading" });
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  expect(screen.getByRole("status")).toHaveTextContent("Downloading missing game files");

  await emit({ id: "p1", stage: "downloading", done: 50, total: 200 });
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");

  await emit({ id: "p1", stage: "starting_offline" });
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  await act(async () => finish());
  expect(screen.getByRole("status")).toHaveTextContent("Launch started");
});

test("a failed launch clears the toast and ignores setup progress", async () => {
  await play();
  await screen.findByRole("progressbar");
  await act(async () => fail("Profile setup is not complete"));
  expect(screen.queryByRole("progressbar")).toBeNull();
});
