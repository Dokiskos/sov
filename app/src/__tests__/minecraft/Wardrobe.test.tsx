import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { confirmDialog, mcSetSkin } from "../../api";
import { Wardrobe, loadSkin } from "../../components/minecraft/Wardrobe";
import { profile } from "./fixtures";

vi.mock("../../api", () => ({ confirmDialog: vi.fn(), mcSetSkin: vi.fn() }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

const props = { profile: profile(), blocked: false, onSaved: vi.fn(), onClose: vi.fn() };

test("a Microsoft account can preview but never apply local skins", () => {
  render(<Wardrobe {...props} player={null} />);
  expect(screen.getByText(/Change your Microsoft skin/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Apply skin" })).toBeNull();
  expect(screen.getByRole("button", { name: "Choose skin PNG" })).toBeEnabled();
});

test("restore targets the selected profile and player only after confirmation", async () => {
  vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<Wardrobe {...props} player="Sky_42" />);
  const restore = screen.getByRole("button", { name: "Restore previous skin" });
  fireEvent.click(restore);
  await waitFor(() => expect(restore).toBeEnabled());
  expect(confirmDialog).toHaveBeenCalledWith(expect.stringMatching(/Sky_42 in Survival/));
  expect(mcSetSkin).not.toHaveBeenCalled();
  fireEvent.click(restore);
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledOnce());
  expect(mcSetSkin).toHaveBeenCalledWith("p1", null, "Sky_42");
});

test("running blocks writes and invalid uploads never reach the game", async () => {
  render(<Wardrobe {...props} player="Sky_42" blocked />);
  expect(screen.getByRole("button", { name: "Restore previous skin" })).toBeDisabled();
  await expect(loadSkin(new File(["not a png"], "bad.jpg"))).rejects.toThrow("64 × 64");
  await expect(loadSkin(new File([new Uint8Array(1048577)], "huge.png"))).rejects.toThrow("64 × 64");
  expect(mcSetSkin).not.toHaveBeenCalled();
});
