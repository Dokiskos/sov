import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SettingsPage } from "../components/SettingsPage";
import { getSettings, setSettings } from "../api";

vi.mock("../api", () => ({ getSettings: vi.fn(), setSettings: vi.fn() }));

const stored = { sgdb_api_key: null, hide_on_launch: true, restore_on_exit: true, theme: "aurora" };
const noop = () => {};

test("Appearance offers three themes; picking one saves it and applies it to <html>", async () => {
  vi.mocked(getSettings).mockResolvedValue(stored);
  vi.mocked(setSettings).mockResolvedValue();
  render(<SettingsPage onAddGame={noop} onRescan={noop} scanning={false} notify={noop} />);

  const group = screen.getByRole("radiogroup", { name: "Appearance" });
  const options = screen.getAllByRole("radio");
  expect(options.map((o) => o.closest("label")?.textContent)).toEqual([
    expect.stringContaining("Aurora"),
    expect.stringContaining("Sunset"),
    expect.stringContaining("Sakura"),
  ]);
  expect(group).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("radio", { name: /Aurora/ })).toBeChecked());

  fireEvent.click(screen.getByRole("radio", { name: /Sunset/ }));
  await waitFor(() => expect(setSettings).toHaveBeenCalledWith({ ...stored, theme: "sunset" }));
  expect(document.documentElement.dataset.theme).toBe("sunset");
  expect(screen.getByRole("radio", { name: /Sunset/ })).toBeChecked();
});

test("an unknown stored theme shows as Aurora", async () => {
  vi.mocked(getSettings).mockResolvedValue({ ...stored, theme: "neon" });
  render(<SettingsPage onAddGame={noop} onRescan={noop} scanning={false} notify={noop} />);
  await waitFor(() => expect(screen.getByRole("radio", { name: /Aurora/ })).toBeChecked());
});
