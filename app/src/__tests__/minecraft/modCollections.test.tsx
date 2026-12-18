import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import type { ModEntry } from "../../api";
import { ModsPanel } from "../../components/minecraft/ModsPanel";
import {
  MAX_MODS, applySteps, blocker, decodeCode, encodeCode, fromProfile, loadCollections, plan, saveCollections, type Collection,
} from "../../components/minecraft/collectionCode";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));

const entry = (p: string, v: string, over: Partial<ModEntry> = {}): ModEntry =>
  ({ project_id: p, version_id: v, file_name: `${p}.jar`, sha512: "", enabled: true, bundled: false, ...over });
const col = (over: Partial<Collection> = {}): Collection =>
  ({ id: "c1", name: "Pack", mc: "1.21.1", loader: "fabric", mods: [{ project_id: "AAAAAAAA", version_id: "11111111" }, { project_id: "BBBBBBBB", version_id: "22222222" }], ...over });

beforeEach(() => {
  localStorage.clear();
  vi.mocked(invoke).mockReset();
});

test("share code round-trips and carries only name, mc, loader and ids", () => {
  const c = col({ name: "Café ☕", mods: [{ project_id: "AAAAAAAA", version_id: "11111111", title: "Secret title" }] });
  const code = encodeCode(c);
  expect(code.startsWith("SOV1.")).toBe(true);
  const json = JSON.parse(atob(code.slice(5).replace(/-/g, "+").replace(/_/g, "/")));
  expect(Object.keys(json).sort()).toEqual(["l", "m", "mc", "n", "v"]);
  expect(JSON.stringify(json)).not.toContain("Secret");
  expect(decodeCode(` ${code}\n`)).toEqual({ ok: { id: "", name: "Café ☕", mc: "1.21.1", loader: "fabric", mods: [{ project_id: "AAAAAAAA", version_id: "11111111" }] } });
});

test("decodeCode rejects empty, long, malformed, other-version and invalid content", () => {
  const enc = (o: unknown) => "SOV1." + btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  const ok = { v: 1, n: "x", mc: "1.21.1", l: "fabric", m: [["AAAAAAAA", "11111111"]] };
  expect(decodeCode("  ")).toEqual({ error: "empty" });
  expect(decodeCode("SOV1." + "A".repeat(13000))).toEqual({ error: "long" });
  expect(decodeCode("hello world")).toEqual({ error: "format" });
  expect(decodeCode("SOV1.!!!")).toEqual({ error: "format" });
  expect(decodeCode("SOV1.AAAA")).toEqual({ error: "format" });
  expect(decodeCode("SOV2.AAAA")).toEqual({ error: "version" });
  expect(decodeCode(enc({ ...ok, v: 2 }))).toEqual({ error: "version" });
  expect(decodeCode(enc({ ...ok, l: "vanilla" }))).toEqual({ error: "content" });
  expect(decodeCode(enc({ ...ok, mc: "../x" }))).toEqual({ error: "content" });
  expect(decodeCode(enc({ ...ok, m: [] }))).toEqual({ error: "content" });
  expect(decodeCode(enc({ ...ok, m: [["AAAAAAAA", "11111111"], ["AAAAAAAA", "22222222"]] }))).toEqual({ error: "content" });
  expect(decodeCode(enc({ ...ok, m: [["C:\\x", "11111111"]] }))).toEqual({ error: "content" });
  expect(decodeCode(enc({ ...ok, m: [["https://e", "11111111"]] }))).toEqual({ error: "content" });
  const many = Array.from({ length: MAX_MODS + 1 }, (_, i) => [String(i).padStart(8, "0"), "11111111"]);
  expect(decodeCode(enc({ ...ok, m: many }))).toEqual({ error: "content" });
  expect(decodeCode(enc({ ...ok, n: "\u0000\u0001" }))).toEqual({ error: "content" });
});

test("fromProfile keeps only enabled, non-bundled Modrinth mods; storage drops bad entries", () => {
  const p = profile();
  const c = fromProfile(p, [entry("AAAAAAAA", "11111111"), entry("BBBBBBBB", "22222222", { enabled: false }), entry("CCCCCCCC", "33333333", { bundled: true }), entry("x", "y")], "  Mine  ", "id1");
  expect(c?.mods).toEqual([{ project_id: "AAAAAAAA", version_id: "11111111" }]);
  expect(c?.name).toBe("Mine");
  expect(fromProfile(profile({ loader: "vanilla" }), [entry("AAAAAAAA", "11111111")], "n", "i")).toBeNull();
  expect(fromProfile(p, [], "n", "i")).toBeNull();
  saveCollections([col()]);
  localStorage.setItem("sov-mc-collections", JSON.stringify([col(), { name: "bad" }, "x"]));
  expect(loadCollections().map((x) => x.id)).toEqual(["c1"]);
  localStorage.setItem("sov-mc-collections", "{not json");
  expect(loadCollections()).toEqual([]);
});

test("blocker explains loader, version, vanilla and unsupported profiles", () => {
  expect(blocker(profile(), col())).toBeNull();
  expect(blocker(profile({ loader: "forge" }), col())).toBe("loader");
  expect(blocker(profile({ mc_version: "1.20.1" }), col())).toBe("mc");
  expect(blocker(profile({ loader: "vanilla" }), col())).toBe("vanilla");
  expect(blocker(profile({ kind: "rust" }), col())).toBe("unsupported");
});

test("plan separates new, changed, same and bundled; applySteps keeps going after a failure", async () => {
  const c = col({ mods: [
    { project_id: "AAAAAAAA", version_id: "11111111" }, { project_id: "BBBBBBBB", version_id: "22222222" },
    { project_id: "CCCCCCCC", version_id: "33333333" }, { project_id: "DDDDDDDD", version_id: "44444444" },
  ] });
  const steps = plan([entry("AAAAAAAA", "11111111"), entry("BBBBBBBB", "99999999"), entry("CCCCCCCC", "00000000", { bundled: true })], c);
  expect(steps.map((s) => s.action)).toEqual(["same", "change", "bundled", "add"]);
  const add = vi.fn(async (p: string) => { if (p === "BBBBBBBB") throw "version gone"; });
  const r = await applySteps(steps, add);
  expect(add).toHaveBeenCalledTimes(2);
  expect(r).toEqual({ done: ["DDDDDDDD"], failed: [{ project_id: "BBBBBBBB", error: "version gone" }] });
});

test("a disabled mod of the planned version is enabled with the toggle, not reinstalled", async () => {
  const c = col({ mods: [{ project_id: "AAAAAAAA", version_id: "11111111" }] });
  const steps = plan([entry("AAAAAAAA", "11111111", { enabled: false })], c);
  expect(steps.map((s) => s.action)).toEqual(["enable"]);
  const add = vi.fn(async () => {});
  const enable = vi.fn(async () => {});
  expect(await applySteps(steps, add, enable)).toEqual({ done: ["AAAAAAAA"], failed: [] });
  expect(add).not.toHaveBeenCalled();
  expect(enable).toHaveBeenCalledWith("AAAAAAAA");
});

test("panel: save, then preview and apply a code with a partial failure", async () => {
  const have = [entry("AAAAAAAA", "11111111")];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "mc_list_mods") return have;
    if (cmd === "mc_add_mod" && (args as { projectId: string }).projectId === "BBBBBBBB") throw "download failed";
    if (cmd === "mc_check_mods") return { updates: [], warnings: [] };
    return [];
  });
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
  render(<ModsPanel profile={profile()} running={false} notify={() => {}} onChange={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Collections" }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Collection name" }), { target: { value: "Base" } });
  fireEvent.click(screen.getByRole("button", { name: "Save current mods" }));
  expect(await screen.findByRole("button", { name: "Copy code of Base" })).toBeInTheDocument();
  expect(loadCollections()[0]).toMatchObject({ name: "Base", mc: "1.21.1", loader: "fabric" });

  const code = encodeCode(col({ mods: [{ project_id: "AAAAAAAA", version_id: "11111111" }, { project_id: "BBBBBBBB", version_id: "22222222" }, { project_id: "CCCCCCCC", version_id: "33333333" }] }));
  fireEvent.change(screen.getByRole("textbox", { name: "Share code" }), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Read code" }));
  fireEvent.click(await screen.findByRole("button", { name: "Install 2 mods" }));
  expect(await screen.findByText("1 installed, 1 failed.")).toBeInTheDocument();
  expect(screen.getByText(/download failed/)).toBeInTheDocument();
  await waitFor(() => expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === "mc_add_mod")).toHaveLength(2));
});

test("panel: incompatible code shows the limit and cannot install", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "mc_list_mods" ? [] : []));
  render(<ModsPanel profile={profile({ mc_version: "1.20.1" })} running={false} notify={() => {}} onChange={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Collections" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Share code" }), { target: { value: encodeCode(col()) } });
  fireEvent.click(screen.getByRole("button", { name: "Read code" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Built for another Minecraft version than this profile.");
  expect(screen.queryByRole("button", { name: /Install/ })).toBeNull();
});
