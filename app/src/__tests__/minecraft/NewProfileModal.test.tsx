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
    if (cmd === "mc_optional_mods") return [];
    if (cmd === "mc_create") return profile({ installing: true });
    return [];
  });
});

const renderModal = (over = {}) =>
  render(<NewProfileModal onClose={() => {}} onCreated={() => {}} notify={() => {}} {...over} />);

test("rust_and_curseforge_are_disabled_yakinda", async () => {
  renderModal();
  const rust = screen.getByRole("button", { name: /Rust/ });
  expect(rust).toBeDisabled();
  expect(rust).toHaveTextContent("yakında");
  fireEvent.click(screen.getByRole("button", { name: /Özel/ }));
  fireEvent.click(screen.getByRole("button", { name: "İleri →" }));
  const cf = screen.getByRole("button", { name: /CurseForge/ });
  expect(cf).toBeDisabled();
  expect(cf).toHaveTextContent("yakında");
});

const openDoki = () => {
  renderModal();
  fireEvent.click(screen.getByRole("button", { name: /Doki Client/ }));
  fireEvent.click(screen.getByRole("button", { name: "İleri →" }));
};

test("untested_doki_versions_in_collapsed_section", async () => {
  openDoki();
  expect(await screen.findByRole("button", { name: "1.21.1" })).toBeEnabled();
  const details = screen.getByText("Test edilmemiş sürümler").closest("details")!;
  expect(details.open).toBe(false);
  expect(screen.getByRole("button", { name: /26\.3/, hidden: true })).toBeEnabled();
  fireEvent.click(screen.getByText("Test edilmemiş sürümler"));
  expect(details.open).toBe(true);
  expect(screen.getByRole("button", { name: /26\.3/ })).toBeVisible();
  expect(screen.getByText(/oyun açılmayabilir ya da çökebilir/)).toBeVisible();
  expect(screen.queryByText("yakında")).toBeNull();
});

test("untested_doki_version_creates_with_doki_source", async () => {
  openDoki();
  await screen.findByRole("button", { name: "1.21.1" });
  fireEvent.click(screen.getByText("Test edilmemiş sürümler"));
  fireEvent.click(screen.getByRole("button", { name: /26\.3/ }));
  expect(screen.getByRole("button", { name: /26\.3/ })).toHaveTextContent("test edilmedi");
  fireEvent.click(screen.getByRole("button", { name: "Oluştur" }));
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
  expect(screen.queryByText("Test edilmemiş sürümler")).toBeNull();
});

test("no_verified_versions_shows_hint", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mc_versions" ? [{ mc: "26.3", available: false }] : [],
  );
  openDoki();
  expect(await screen.findByText("Henüz doğrulanmış sürüm yok, aşağıdan test edebilirsin.")).toBeInTheDocument();
});

test("scratch_sends_create_req", async () => {
  const onCreated = vi.fn();
  renderModal({ onCreated });
  fireEvent.click(screen.getByRole("button", { name: /Özel/ }));
  fireEvent.click(screen.getByRole("button", { name: "İleri →" }));
  fireEvent.click(screen.getByRole("button", { name: /Sıfırdan/ }));
  fireEvent.change(screen.getByLabelText("Ad"), { target: { value: "Survival" } });
  const mc = screen.getByLabelText("Minecraft");
  await screen.findByRole("option", { name: "1.21.1" });
  fireEvent.change(mc, { target: { value: "1.21.1" } });
  fireEvent.change(screen.getByLabelText("Yükleyici"), { target: { value: "fabric" } });
  await screen.findByRole("option", { name: "0.16.10" });
  fireEvent.click(screen.getByRole("button", { name: "Oluştur" }));
  await waitFor(() => expect(onCreated).toHaveBeenCalled());
  expect(invoke).toHaveBeenCalledWith("mc_create", {
    req: expect.objectContaining({ name: "Survival", kind: "custom", source: "scratch", mc: "1.21.1", loader: "fabric", loader_version: "0.16.10" }),
  });
});
