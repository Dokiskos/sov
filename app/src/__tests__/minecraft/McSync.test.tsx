import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { McSyncCard, PartyMinecraft, ShareProfile, SyncDialog, sharesOf } from "../../components/minecraft/McSync";
import type { McShareCard, Party, SyncPlan, SyncPreview } from "../../api";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(async () => true), open: vi.fn() }));

const SHARE = "5".repeat(16);
const mocked = vi.mocked(invoke);
type Handler = (args: Record<string, unknown> | undefined) => unknown;
function backend(h: Record<string, Handler>) {
  mocked.mockImplementation(async (cmd, args) => {
    const f = h[cmd];
    if (!f) throw new Error(`unexpected ${cmd}`);
    return f(args as Record<string, unknown> | undefined);
  });
}

const plan = (over: Partial<SyncPlan> = {}): SyncPlan => ({ add: [], change: [], toggle: [], remove: [], same: 0, packs_add: [], packs_remove: [], packs_same: 0, configs: 0, ...over });
const item = (project: string, title: string) => ({ project, version: "v".repeat(8), file: `${project}.jar`, sha512: "0".repeat(128), enabled: true, title });
const preview = (over: Partial<SyncPreview> = {}): SyncPreview => ({
  share: SHARE,
  owner: { id: "b".repeat(16), name: "Bob" },
  mine: false,
  name: "Create with friends",
  mc: "1.20.1",
  loader: "fabric",
  loader_version: "0.15.11",
  mods: 2,
  packs: 0,
  target: null,
  target_name: null,
  plan: plan({ add: [item("AANobbMI", "Sodium"), item("P7dR8mSH", "Fabric API")] }),
  problems: [],
  ok: true,
  bytes: 3 * 1024 * 1024,
  local: [],
  titles: [["AANobbMI", "Sodium"], ["P7dR8mSH", "Fabric API"], ["gvQqBUqZ", "Lithium"]],
  running: false,
  ...over,
});
const card = (over: Partial<McShareCard> = {}): McShareCard => ({ id: SHARE, owner: { id: "b".repeat(16), name: "Bob" }, name: "Create with friends", mc: "1.20.1", loader: "fabric", mods: 2, updated: 1, ...over });

beforeEach(() => localStorage.clear());
afterEach(() => {
  mocked.mockReset();
  vi.mocked(listen).mockClear();
});

test("the sync dialog shows what changes, syncs, then opens join with the new profile", async () => {
  const invites: unknown[] = [];
  const onInvite = (e: Event) => invites.push((e as CustomEvent).detail);
  window.addEventListener("minecraft-invite", onInvite);
  backend({ mc_sync_preview: () => preview(), mc_sync_apply: () => "new-profile" });
  const notify = vi.fn();
  const onClose = vi.fn();
  render(<SyncDialog share={SHARE} join="play.example.net" notify={notify} onClose={onClose} />);
  expect(await screen.findByText("Create with friends")).toBeTruthy();
  expect(screen.getByText(/Makes a new profile/)).toBeTruthy();
  expect(screen.getByText("+2")).toBeTruthy();
  expect(screen.getByText(/Sodium, Fabric API/)).toBeTruthy();
  expect(screen.getByText(/Downloads 3\.0 MB from Modrinth/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sync and join" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(mocked).toHaveBeenCalledWith("mc_sync_apply", { share: SHARE });
  expect(invites).toEqual([{ address: "play.example.net", name: "Create with friends", profile: "new-profile" }]);
  window.removeEventListener("minecraft-invite", onInvite);
});

test("a profile that can't be synced says why and won't start", async () => {
  backend({
    mc_sync_preview: () => preview({
      ok: false,
      problems: [{ kind: "gone", project: "AANobbMI" }, { kind: "missing_dep", project: "gvQqBUqZ", needs: "P7dR8mSH" }],
      local: ["secret-mod.jar"],
    }),
  });
  render(<SyncDialog share={SHARE} notify={vi.fn()} onClose={vi.fn()} />);
  expect(await screen.findByText("Sodium is no longer on Modrinth")).toBeTruthy();
  expect(screen.getByText("Lithium needs Fabric API, which this profile doesn't have")).toBeTruthy();
  expect(screen.getByText("secret-mod.jar")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Sync" }) as HTMLButtonElement).disabled).toBe(true);
  expect(mocked).not.toHaveBeenCalledWith("mc_sync_apply", expect.anything());
});

test("a cancelled sync stays open and says nothing changed", async () => {
  let reject: (e: unknown) => void = () => {};
  backend({
    mc_sync_preview: () => preview({ target: "p1", target_name: "My pack" }),
    mc_sync_apply: () => new Promise((_, r) => (reject = r)),
    mc_sync_cancel: () => undefined,
  });
  const notify = vi.fn();
  const onClose = vi.fn();
  render(<SyncDialog share={SHARE} notify={notify} onClose={onClose} />);
  expect(await screen.findByText(/Updates your profile My pack/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sync" }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(mocked).toHaveBeenCalledWith("mc_sync_cancel", { share: SHARE });
  reject("Sync cancelled");
  await waitFor(() => expect(notify).toHaveBeenCalledWith("Sync cancelled; nothing in the profile changed", "info"));
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Sync" })).toBeTruthy();
});

test("sharing remembers the share so the next share updates it, and stopping forgets it", async () => {
  backend({
    mc_sync_share: (a) => ({ id: (a?.share as string) ?? SHARE, mods: 12, packs: 1, configs: a?.configs ? 3 : 0, local: ["mine.jar"], skipped: [] }),
    mc_sync_unshare: () => undefined,
  });
  const p = profile();
  render(<ShareProfile profile={p} notify={vi.fn()} />);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Share profile" }));
  expect(await screen.findByText("12 mods, 1 packs and 3 settings files are shared.")).toBeTruthy();
  expect(screen.getByText(/mine\.jar/)).toBeTruthy();
  expect(mocked).toHaveBeenCalledWith("mc_sync_share", { id: p.id, configs: true, share: undefined });
  expect(sharesOf()[p.id]).toBe(SHARE);
  fireEvent.click(screen.getByRole("button", { name: "Update share" }));
  await waitFor(() => expect(mocked).toHaveBeenCalledWith("mc_sync_share", { id: p.id, configs: true, share: SHARE }));
  fireEvent.click(screen.getByRole("button", { name: "Stop sharing" }));
  await waitFor(() => expect(sharesOf()[p.id]).toBeUndefined());
  expect(mocked).toHaveBeenCalledWith("mc_sync_unshare", { share: SHARE });
});

test("the chat card shows the shared profile, or that it's gone", async () => {
  backend({ mc_sync_card: () => card() });
  const { unmount } = render(<McSyncCard id={SHARE} mine={false} notify={vi.fn()} />);
  expect(await screen.findByText("Create with friends")).toBeTruthy();
  expect(screen.getByText(/1\.20\.1/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sync" })).toBeTruthy();
  unmount();
  backend({ mc_sync_card: () => { throw "Unknown profile"; } });
  render(<McSyncCard id={SHARE} mine notify={vi.fn()} />);
  expect(await screen.findByText("No longer shared")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Sync" })).toBeNull();
});

const party = (over: Partial<Party> = {}): Party => ({
  id: "d".repeat(16), code: "PARTY123", privacy: "friends", leader: "a".repeat(16), you: "a".repeat(16), you_leader: true, max: 8,
  members: [], call: null, lobby: null, poll: null, mc: null, ...over,
} as Party);

test("the leader sets the party's profile and server; a bad address is caught first", async () => {
  backend({ mc_sync_shares: () => [card()], party_mc: () => ({ party: party(), invites: [] }) });
  const onState = vi.fn();
  render(<PartyMinecraft party={party()} notify={vi.fn()} onState={onState} />);
  fireEvent.click(screen.getByRole("button", { name: /Set the party's Minecraft/ }));
  await screen.findByRole("option", { name: /Create with friends/ });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: SHARE } });
  const addr = screen.getByPlaceholderText("play.example.net:25565");
  fireEvent.change(addr, { target: { value: "not a server!" } });
  expect(screen.getByText("Invalid Minecraft server address")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(addr, { target: { value: "Play.Example.net:25565" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onState).toHaveBeenCalled());
  expect(mocked).toHaveBeenCalledWith("party_mc", { share: SHARE, server: "play.example.net:25565" });
});

test("members see the party's profile with sync and join; nothing shows without one", () => {
  const { container, unmount } = render(<PartyMinecraft party={party({ you_leader: false })} notify={vi.fn()} onState={vi.fn()} />);
  expect(container.textContent).toBe("");
  unmount();
  render(<PartyMinecraft party={party({ you_leader: false, mc: { share: card(), server: "play.example.net" } })} notify={vi.fn()} onState={vi.fn()} />);
  expect(screen.getByText("Create with friends")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sync and join" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /party's Minecraft/ })).toBeNull();
});
