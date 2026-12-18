import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { restoreText, saveError, SavesPage } from "../components/SavesPage";
import {
  confirmDialog,
  pickFile,
  pickFolder,
  savesBackup,
  savesDelete,
  savesExport,
  savesFavorite,
  savesHistory,
  savesImport,
  savesList,
  savesRestore,
  savesSettings,
  savesVerify,
  type Game,
  type SaveBackup,
  type SaveGame,
} from "../api";

vi.mock("../api", () => ({
  confirmDialog: vi.fn(async () => true),
  pickFile: vi.fn(),
  pickFolder: vi.fn(),
  savesBackup: vi.fn(),
  savesDelete: vi.fn(async () => {}),
  savesExport: vi.fn(),
  savesFavorite: vi.fn(async () => {}),
  savesHistory: vi.fn(),
  savesImport: vi.fn(),
  savesList: vi.fn(),
  savesOpen: vi.fn(async () => {}),
  savesRestore: vi.fn(async () => ({ safety: "x.zip" })),
  savesSettings: vi.fn(),
  savesVerify: vi.fn(async () => {}),
  getSettings: vi.fn(async () => null),
}));

const terraria: SaveGame = {
  id: "steam:105600",
  name: "Terraria",
  in_library: true,
  known: true,
  roots: [
    { label: "Players", path: "C:\\Users\\a\\Documents\\My Games\\Terraria\\Players" },
    { label: "Worlds", path: "C:\\Users\\a\\Documents\\My Games\\Terraria\\Worlds" },
  ],
  settings: { auto: true, folders: [], max_count: 10, max_mb: 2048 },
  configured: false,
  steam_cloud: true,
  count: 2,
  bytes: 3 * 1048576,
  last: 1_797_000_000,
  running: false,
};
const entry = (file: string, over: Partial<SaveBackup> = {}): SaveBackup => ({
  file,
  created: 1_797_000_000,
  reason: "before_launch",
  size: 1048576,
  bytes: 1048576,
  files: 4,
  labels: ["Players", "Worlds"],
  favorite: false,
  readable: true,
  ...over,
});
const history = [entry("b.zip"), entry("a.zip", { reason: "manual", favorite: true, created: 1_796_000_000 })];
const library = [{ id: "steam:105600", name: "Terraria" }, { id: "manual:abc", name: "Indie Game" }] as Game[];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(confirmDialog).mockResolvedValue(true);
  vi.mocked(savesList).mockResolvedValue([terraria]);
  vi.mocked(savesHistory).mockResolvedValue(history);
});

test("shows the game's save folders, the Steam Cloud warning and its backups", async () => {
  render(<SavesPage games={library} runningId={null} notify={() => {}} />);
  expect(await screen.findByText("Players")).toBeInTheDocument();
  expect(screen.getByText("Worlds")).toBeInTheDocument();
  expect(screen.getByRole("note")).toHaveTextContent(/Steam Cloud/);
  expect(await screen.findByText(/Before playing · 1\.0 MB · 4 files/)).toBeInTheDocument();
  expect(screen.getByText(/Backed up by you/)).toBeInTheDocument();
  expect(screen.getByText("2 backups · 2.0 MB")).toBeInTheDocument();
  // a library game with no saves found yet can still be picked
  expect(screen.getByRole("option", { name: "Indie Game" })).toBeInTheDocument();
});

test("Back up now says so when nothing changed", async () => {
  vi.mocked(savesBackup).mockResolvedValue({ made: false, entry: history[0], pruned: [] });
  const notify = vi.fn();
  render(<SavesPage games={library} runningId={null} notify={notify} />);
  fireEvent.click(await screen.findByRole("button", { name: "Back up now" }));
  await waitFor(() => expect(notify).toHaveBeenCalledWith("Nothing changed since the last backup", "info"));
  expect(savesBackup).toHaveBeenCalledWith("steam:105600");
  // the list and the history are read again afterwards
  await waitFor(() => expect(savesHistory).toHaveBeenCalledTimes(2));
});

test("restoring asks first, with the Steam Cloud warning, then restores", async () => {
  const notify = vi.fn();
  render(<SavesPage games={library} runningId={null} notify={notify} />);
  await screen.findByText(/Before playing/);
  fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]);
  await waitFor(() => expect(savesRestore).toHaveBeenCalledWith("steam:105600", "b.zip"));
  const asked = vi.mocked(confirmDialog).mock.calls[0][0];
  expect(asked).toMatch(/backs up the current saves first/);
  expect(asked).toMatch(/Turn Steam Cloud off/);
  expect(notify).toHaveBeenCalledWith("Saves restored", "info");
});

test("a no at the question restores nothing", async () => {
  vi.mocked(confirmDialog).mockResolvedValue(false);
  render(<SavesPage games={library} runningId={null} notify={() => {}} />);
  await screen.findByText(/Before playing/);
  fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]);
  await waitFor(() => expect(confirmDialog).toHaveBeenCalled());
  expect(savesRestore).not.toHaveBeenCalled();
});

test("restore is off while the game runs, and for a damaged backup", async () => {
  vi.mocked(savesHistory).mockResolvedValue([entry("b.zip"), entry("bad.zip", { readable: false, reason: null })]);
  const { rerender } = render(<SavesPage games={library} runningId={null} notify={() => {}} />);
  await screen.findByText("Damaged, can't be restored");
  const [ok, bad] = screen.getAllByRole("button", { name: "Restore" });
  expect(ok).toBeEnabled();
  expect(bad).toBeDisabled();
  rerender(<SavesPage games={library} runningId="steam:105600" notify={() => {}} />);
  expect(screen.getAllByRole("button", { name: "Restore" })[0]).toBeDisabled();
  expect(screen.getByText("Close the game before restoring its saves")).toBeInTheDocument();
});

test("starred backups can't be deleted, and the star toggles", async () => {
  render(<SavesPage games={library} runningId={null} notify={() => {}} />);
  await screen.findByText(/Backed up by you/);
  const rows = screen.getAllByRole("listitem").filter((li) => within(li).queryByRole("button", { name: "Delete" }));
  const [plain, starred] = rows;
  expect(within(starred).getByRole("button", { name: "Delete" })).toBeDisabled();
  expect(within(starred).getByRole("button", { name: "Unstar this backup" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(within(plain).getByRole("button", { name: "Star this backup" }));
  await waitFor(() => expect(savesFavorite).toHaveBeenCalledWith("steam:105600", "b.zip", true));
  fireEvent.click(within(plain).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(savesDelete).toHaveBeenCalledWith("steam:105600", "b.zip"));
});

test("limits are clamped and saved, and the auto switch saves", async () => {
  vi.mocked(savesSettings).mockImplementation(async (_id, s) => ({ ...terraria, settings: s }));
  render(<SavesPage games={library} runningId={null} notify={() => {}} />);
  const count = await screen.findByRole("spinbutton", { name: "Backups to keep" });
  fireEvent.change(count, { target: { value: "500" } });
  fireEvent.blur(count);
  await waitFor(() => expect(savesSettings).toHaveBeenCalledWith("steam:105600", { auto: true, folders: [], max_count: 200, max_mb: 2048 }));
  fireEvent.click(screen.getByRole("switch", { name: /Back up when I play/ }));
  await waitFor(() => expect(savesSettings).toHaveBeenLastCalledWith("steam:105600", expect.objectContaining({ auto: false })));
});

test("a library game with no saves found gets a folder picked by hand", async () => {
  vi.mocked(savesHistory).mockResolvedValue([]);
  vi.mocked(pickFolder).mockResolvedValue("D:\\Indie\\Saves");
  vi.mocked(savesSettings).mockImplementation(async (id, s) => ({ ...terraria, id, name: "Indie Game", known: false, steam_cloud: false, settings: s }));
  render(<SavesPage games={library} runningId={null} notify={() => {}} />);
  fireEvent.change(await screen.findByRole("combobox", { name: "Game" }), { target: { value: "manual:abc" } });
  expect(await screen.findByText("SOV couldn't find this game's saves. Pick the folder it saves to.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Back up now" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Add a save folder" }));
  await waitFor(() =>
    expect(savesSettings).toHaveBeenCalledWith("manual:abc", { auto: true, folders: ["D:\\Indie\\Saves"], max_count: 10, max_mb: 2048 }),
  );
});

test("import takes a zip and export writes to the chosen folder", async () => {
  vi.mocked(pickFile).mockResolvedValue("C:\\Downloads\\Terraria saves.zip");
  vi.mocked(savesImport).mockResolvedValue(entry("c.zip", { reason: "imported" }));
  vi.mocked(pickFolder).mockResolvedValue("C:\\Users\\a\\Desktop");
  vi.mocked(savesExport).mockResolvedValue("C:\\Users\\a\\Desktop\\Terraria saves 2026-12-11 14-40.zip");
  const notify = vi.fn();
  render(<SavesPage games={library} runningId={null} notify={notify} />);
  fireEvent.click(await screen.findByRole("button", { name: "Import a backup" }));
  await waitFor(() => expect(savesImport).toHaveBeenCalledWith("steam:105600", "C:\\Downloads\\Terraria saves.zip"));
  expect(pickFile).toHaveBeenCalledWith("SOV backup", ["zip"]);
  await screen.findByText(/Before playing/);
  fireEvent.click(screen.getAllByRole("button", { name: "Export" })[0]);
  await waitFor(() => expect(savesExport).toHaveBeenCalledWith("steam:105600", "b.zip", "C:\\Users\\a\\Desktop"));
  await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^Saved to .*14-40\.zip$/), "info"));
});

test("Check reports a sound backup, and errors come back as a toast", async () => {
  vi.mocked(savesVerify).mockRejectedValueOnce("This backup is damaged, so it can't be restored");
  const notify = vi.fn();
  render(<SavesPage games={library} runningId={null} notify={notify} />);
  await screen.findByText(/Before playing/);
  fireEvent.click(screen.getAllByRole("button", { name: "Check" })[0]);
  await waitFor(() => expect(notify).toHaveBeenCalledWith("This backup is damaged, so it can't be restored"));
  fireEvent.click(screen.getAllByRole("button", { name: "Check" })[0]);
  await waitFor(() => expect(notify).toHaveBeenCalledWith("This backup is fine", "info"));
});

test("restore text leaves out Steam Cloud when the game doesn't use it", () => {
  const text = restoreText({ ...terraria, steam_cloud: false }, history[0]);
  expect(text).toMatch(/^Restore Terraria's saves from /);
  expect(text).not.toMatch(/Steam Cloud/);
});

test("an OS error after the known start keeps its detail", () => {
  expect(saveError("Couldn't read or write the save files: Access is denied.")).toBe("Couldn't read or write the save files: Access is denied.");
  expect(saveError("Backup not found")).toBe("Backup not found");
});
