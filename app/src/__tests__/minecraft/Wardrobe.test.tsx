import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { confirmDialog, mcCurrentSkin, mcImportSkin, mcSetSkin } from "../../api";
import { Wardrobe, loadSkin } from "../../components/minecraft/Wardrobe";
import { profile } from "./fixtures";

vi.mock("../../api", () => ({ confirmDialog: vi.fn(), mcCurrentSkin: vi.fn().mockResolvedValue(null), mcSetSkin: vi.fn(), mcImportSkin: vi.fn() }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  vi.stubGlobal("createImageBitmap", async () => ({ close() {} }));
});

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

// Minimal valid 64x64 PNG header: signature + IHDR chunk. `seed` makes the bytes (and so the skin) unique.
const png = (seed = 0) => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 64, 0, 0, 0, 64, 8, 6, 0, 0, 0, seed]);
  return b;
};
const upload = (name: string, bytes = png()) => {
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  fireEvent.change(input, { target: { files: [new File([bytes], name, { type: "image/png" })] } });
};
const fabric = profile({ mc_version: "26.2" });
const props = { profile: fabric, blocked: false, onSaved: vi.fn(), onClose: vi.fn() };

test("a Microsoft account can preview but never apply local skins", () => {
  render(<Wardrobe {...props} player={null} />);
  expect(screen.getByText(/Change your Microsoft skin/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Apply skin" })).toBeNull();
  expect(screen.getByRole("button", { name: "Choose skin PNG" })).toBeEnabled();
  expect(screen.getByText("Your wardrobe is empty")).toBeInTheDocument();
});

test("uploading adds a selected card; apply sends bytes and the chosen arm model after confirmation", async () => {
  vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<Wardrobe {...props} player="Sky_42" />);
  upload("hero.png");
  const card = await screen.findByRole("button", { name: "hero" });
  expect(card).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Slim" }));
  const apply = screen.getByRole("button", { name: "Apply skin" });
  fireEvent.click(apply);
  await waitFor(() => expect(apply).toBeEnabled());
  expect(confirmDialog).toHaveBeenCalledWith(expect.stringMatching(/Sky_42 in all compatible profiles.*this PC only/));
  expect(mcSetSkin).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledOnce());
  expect(mcSetSkin).toHaveBeenCalledWith("p1", Array.from(png()), "Sky_42", true);
});

test("selection and arm model are remembered across profiles for one player only", async () => {
  const first = render(<Wardrobe {...props} player="Sky_42" />);
  upload("one.png", png(1));
  await screen.findByRole("button", { name: "one" });
  upload("two.png", png(2));
  await screen.findByRole("button", { name: "two" });
  fireEvent.click(screen.getByRole("button", { name: "one" }));
  fireEvent.click(screen.getByRole("button", { name: "Slim" }));
  first.unmount();

  render(<Wardrobe {...props} profile={profile({ id: "p2", mc_version: "26.3" })} player="sky_42" />);
  expect(screen.getByRole("button", { name: "one" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Slim" })).toHaveAttribute("aria-pressed", "true");
  render(<Wardrobe {...props} player="Other_1" />);
  const other = screen.getAllByRole("button", { name: "one" })[1];
  expect(other).toHaveAttribute("aria-pressed", "false");
  expect(screen.getAllByRole("button", { name: "Slim" })[1]).toHaveAttribute("aria-pressed", "false");
});

test("another account never sees the most recent skin as selected, and cannot apply until it chooses one", async () => {
  vi.mocked(confirmDialog).mockResolvedValue(true);
  const first = render(<Wardrobe {...props} player="Sky_42" />);
  upload("old.png", png(1));
  await screen.findByRole("button", { name: "old" });
  upload("latest.png", png(2));
  await screen.findByRole("button", { name: "latest" });
  first.unmount();

  render(<Wardrobe {...props} profile={profile({ id: "p2", mc_version: "26.3" })} player="Other_1" />);
  for (const name of ["latest", "old"]) expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByText("Select a skin to preview")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Apply skin" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Classic" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Slim" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Remove from wardrobe" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Next skin" })); // from nothing, stepping lands on the first skin
  expect(screen.getByRole("button", { name: "latest" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Apply skin" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Apply skin" }));
  await waitFor(() => expect(mcSetSkin).toHaveBeenCalledWith("p2", Array.from(png(2)), "Other_1", false));
});

test("a saved legacy library is still available to an account that has not picked", () => {
  const src = "data:image/png;base64," + btoa(String.fromCharCode(...png(3)));
  localStorage.setItem("sov-skin-wardrobe", JSON.stringify([{ name: "legacy", src }]));
  render(<Wardrobe {...props} player="Sky_42" />);
  expect(screen.getByRole("button", { name: "legacy" })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: "Apply skin" })).toBeDisabled();
});

test("the empty library is a keyboard-accessible upload target", () => {
  render(<Wardrobe {...props} player="Sky_42" />);
  const click = vi.spyOn(document.querySelector<HTMLInputElement>("input[type=file]")!, "click");
  const empty = screen.getByRole("button", { name: /Your wardrobe is empty/ });
  fireEvent.click(empty);
  fireEvent.keyDown(empty, { key: "Enter" });
  fireEvent.keyDown(empty, { key: " " });
  expect(click).toHaveBeenCalledTimes(3);
});

test("only one optional patch number is supported, like the Rust check", () => {
  for (const mc of ["26.2.1.1", "26.20", "26.2.", "26.2-pre1"]) {
    const view = render(<Wardrobe {...props} profile={profile({ mc_version: mc })} player="Sky_42" />);
    expect(screen.getByText("Local skins require Fabric 26.2 or 26.3")).toBeInTheDocument();
    view.unmount();
  }
});

test("favorites filter the grid", async () => {
  render(<Wardrobe {...props} player="Sky_42" />);
  upload("one.png", png(1));
  await screen.findByRole("button", { name: "one" });
  upload("two.png", png(2));
  await screen.findByRole("button", { name: "two" });
  fireEvent.click(screen.getByRole("button", { name: "Favorite one" }));
  fireEvent.click(screen.getByRole("button", { name: /^Favorites/ }));
  expect(screen.queryByRole("button", { name: "two" })).toBeNull();
  expect(screen.getByRole("button", { name: "one" })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
  expect(screen.getByText("No skins match")).toBeInTheDocument();
});

test("restore targets all compatible profiles for the player only after confirmation, without an arm model", async () => {
  vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<Wardrobe {...props} player="Sky_42" />);
  const restore = screen.getByRole("button", { name: "Restore previous skin" });
  fireEvent.click(restore);
  await waitFor(() => expect(restore).toBeEnabled());
  expect(confirmDialog).toHaveBeenCalledWith(expect.stringMatching(/Sky_42 in all compatible profiles/));
  expect(mcSetSkin).not.toHaveBeenCalled();
  fireEvent.click(restore);
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledOnce());
  expect(mcSetSkin).toHaveBeenCalledWith("p1", null, "Sky_42");
  expect(vi.mocked(mcSetSkin).mock.calls[0]).toHaveLength(3);
});

test("a running game or a version other than Fabric 26.2/26.3 blocks writes", async () => {
  const running = render(<Wardrobe {...props} player="Sky_42" blocked />);
  expect(screen.getByRole("button", { name: "Restore previous skin" })).toBeDisabled();
  expect(screen.getByText("Close the game first")).toBeInTheDocument();
  running.unmount();

  for (const p of [profile({ mc_version: "1.21.1" }), profile({ mc_version: "26.1" }), profile({ mc_version: "26.2", loader: "forge" })]) {
    const view = render(<Wardrobe {...props} profile={p} player="Sky_42" />);
    expect(screen.getByRole("button", { name: "Apply skin" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Restore previous skin" })).toBeDisabled();
    expect(screen.getByText("Local skins require Fabric 26.2 or 26.3")).toBeInTheDocument();
    view.unmount();
  }
  render(<Wardrobe {...props} profile={profile({ mc_version: "26.3.1" })} player="Sky_42" />);
  expect(screen.getByRole("button", { name: "Restore previous skin" })).toBeEnabled();
  expect(mcSetSkin).not.toHaveBeenCalled();
});

test("invalid uploads never reach the game", async () => {
  render(<Wardrobe {...props} player="Sky_42" />);
  upload("bad.png", new TextEncoder().encode("not a png at all, not a png at all, not a png"));
  expect(await screen.findByRole("alert")).toHaveTextContent("64 × 64");
  expect(screen.queryByRole("button", { name: "bad" })).toBeNull();
  await expect(loadSkin(new File(["not a png"], "bad.jpg"))).rejects.toThrow("64 × 64");
  await expect(loadSkin(new File([new Uint8Array(1048577)], "huge.png"))).rejects.toThrow("64 × 64");
  expect(mcSetSkin).not.toHaveBeenCalled();
});

test("import by username or texture link goes through the backend and the PNG checks", async () => {
  vi.mocked(mcImportSkin).mockResolvedValueOnce(Array.from(png(7))).mockResolvedValueOnce(Array.from(png(8))).mockResolvedValueOnce(Array.from(png(9))).mockRejectedValueOnce("Player not found");
  render(<Wardrobe {...props} player="Sky_42" />);
  fireEvent.click(screen.getByRole("button", { name: "Import by name or link" }));
  const box = screen.getByRole("textbox", { name: "Minecraft username or textures.minecraft.net link" });
  const go = screen.getByRole("button", { name: "Import" });

  fireEvent.change(box, { target: { value: "not a name!" } });
  fireEvent.click(go);
  expect(await screen.findByRole("alert")).toHaveTextContent("textures.minecraft.net skin link");
  expect(mcImportSkin).not.toHaveBeenCalled();

  fireEvent.change(box, { target: { value: "  Notch " } });
  fireEvent.click(go);
  await screen.findByRole("button", { name: "Notch" });
  expect(mcImportSkin).toHaveBeenLastCalledWith("Notch");

  fireEvent.click(screen.getByRole("button", { name: "Import by name or link" }));
  const url = "https://textures.minecraft.net/texture/" + "ab12".repeat(16);
  fireEvent.change(screen.getByRole("textbox", { name: /textures/ }), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByRole("button", { name: "skin-ab12ab" });
  expect(mcImportSkin).toHaveBeenLastCalledWith(url);

  // Plain http and an uppercase hash are normalized to the official https link; short hashes never reach the backend.
  fireEvent.click(screen.getByRole("button", { name: "Import by name or link" }));
  fireEvent.change(screen.getByRole("textbox", { name: /textures/ }), { target: { value: "http://textures.minecraft.net/texture/" + "CD34".repeat(16) } });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByRole("button", { name: "skin-cd34cd" });
  expect(mcImportSkin).toHaveBeenLastCalledWith("https://textures.minecraft.net/texture/" + "cd34".repeat(16));
  fireEvent.click(screen.getByRole("button", { name: "Import by name or link" }));
  fireEvent.change(screen.getByRole("textbox", { name: /textures/ }), { target: { value: "https://textures.minecraft.net/texture/" + "ab".repeat(10) } });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("textures.minecraft.net skin link");
  expect(mcImportSkin).toHaveBeenCalledTimes(3);

  fireEvent.change(screen.getByRole("textbox", { name: /textures/ }), { target: { value: "Ghost_1" } });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Player not found");
});

test("the migrated active skin and a restore both follow the player into new profiles", async () => {
  const encoded = (seed: number) => btoa(String.fromCharCode(...png(seed)));
  vi.mocked(mcCurrentSkin).mockResolvedValueOnce([encoded(1), true]);
  vi.mocked(mcSetSkin).mockResolvedValueOnce([encoded(2), false]);
  vi.mocked(confirmDialog).mockResolvedValueOnce(true);
  const view = render(<Wardrobe {...props} player="Sky_42" />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Slim" })).toHaveAttribute("aria-pressed", "true"));
  fireEvent.click(screen.getByRole("button", { name: "Restore previous skin" }));
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledOnce());
  view.unmount();
  render(<Wardrobe {...props} profile={profile({ id: "p3", mc_version: "26.3" })} player="Sky_42" />);
  expect(screen.getByRole("button", { name: "Classic" })).toHaveAttribute("aria-pressed", "true");
  expect(mcCurrentSkin).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Apply skin" }));
  await waitFor(() => expect(mcSetSkin).toHaveBeenCalledWith("p3", Array.from(png(2)), "Sky_42", false));
});
