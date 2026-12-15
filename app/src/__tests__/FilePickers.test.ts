import { expect, test, vi } from "vitest";
import { open } from "@tauri-apps/plugin-dialog";
import { pickFile, pickFolder, pickImage } from "../api";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/path", () => ({
  pictureDir: async () => "C:\\Pictures",
  downloadDir: async () => "C:\\Downloads",
  desktopDir: async () => "C:\\Desktop",
}));

test("file pickers use the matching folder and keep each file type's last directory", async () => {
  vi.mocked(open).mockResolvedValueOnce("D:\\Ekran görüntüleri\\Profil.png");
  await pickImage();
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: "C:\\Pictures" }));
  await pickFile("Modpack", ["mrpack"]);
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: "C:\\Downloads" }));
  await pickImage();
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: "D:\\Ekran görüntüleri\\" }));
  await pickFolder("D:\\My clips");
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ directory: true, defaultPath: "D:\\My clips" }));
});
