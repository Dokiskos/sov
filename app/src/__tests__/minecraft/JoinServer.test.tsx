import { afterEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { JoinServer, validAddress } from "../../components/minecraft/JoinServer";
import { profile } from "./fixtures";

const initial = { name: "Friends", address: "play.example.net:25567" };
const local = profile();
const onJoin = vi.fn(async () => {});
afterEach(() => { localStorage.removeItem("sov-mc-favorites"); onJoin.mockClear(); });

test("address accepts DNS, IPv4 and bracketed IPv6 but no links, flags or invalid ports", () => {
  for (const addr of ["localhost", "a-b.test:1", "127.0.0.1", "[::1]:25565"]) expect(validAddress(addr)).toBe(true);
  for (const addr of ["-host", "https://bad", "bad:65536", "host:0", "a..b", "x --demo", "[:::]:3000"]) expect(validAddress(addr)).toBe(false);
});

test("an invite waits for explicit join, and a favorite can be recalled and removed", () => {
  const props = { profiles: [local], player: "Ava_01", running: false, onClose: vi.fn(), onJoin };
  const view = render(<JoinServer initial={initial} {...props} />);
  expect(onJoin).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add to favorites" }));
  view.unmount();
  render(<JoinServer initial={{ name: "", address: "" }} {...props} />);
  fireEvent.click(screen.getByText("Friends"));
  fireEvent.click(screen.getByRole("button", { name: "Remove from favorites" }));
  fireEvent.click(screen.getByRole("button", { name: "Join" }));
  expect(onJoin).toHaveBeenCalledWith(local, initial.address);
});

test("Microsoft launch copies the address and never passes a direct join argument", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const microsoft = profile();
  render(<JoinServer initial={initial} profiles={[microsoft]} player={null} running={false} onClose={vi.fn()} onJoin={onJoin} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy and launch" }));
  await waitFor(() => expect(onJoin).toHaveBeenCalledWith(microsoft, undefined));
  expect(writeText).toHaveBeenCalledWith(initial.address);
});

test("offline joins below 1.20 copy the address instead of a direct join", async () => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => {}) } });
  const old = profile({ mc_version: "1.16.5" });
  render(<JoinServer initial={initial} profiles={[old]} player="Ava_01" running={false} onClose={vi.fn()} onJoin={onJoin} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy and launch" }));
  await waitFor(() => expect(onJoin).toHaveBeenCalledWith(old, undefined));
});
