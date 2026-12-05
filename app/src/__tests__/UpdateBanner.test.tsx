import { expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UpdateBanner } from "../components/UpdateBanner";
import { onUpdateStatus, updateApply, updateStatus, type UpdateStatus } from "../api";

vi.mock("../api", () => ({ updateStatus: vi.fn(), updateApply: vi.fn(), onUpdateStatus: vi.fn() }));

const ready: UpdateStatus = { current: "1.3.0", state: "ready", version: "1.3.1", message: null };

test("a ready update offers restart or later", async () => {
  let emit: (s: UpdateStatus) => void = () => {};
  vi.mocked(updateStatus).mockResolvedValue({ ...ready, state: "idle", version: null });
  vi.mocked(updateApply).mockRejectedValue("A game is running.");
  vi.mocked(onUpdateStatus).mockImplementation(async (cb) => {
    emit = cb;
    return () => {};
  });
  const notify = vi.fn();
  render(<UpdateBanner notify={notify} />);
  await waitFor(() => expect(updateStatus).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: "Restart to update" })).toBeNull();

  act(() => emit(ready));
  expect(screen.getByText("Doki 1.3.1 is ready")).toBeInTheDocument();
  // A later periodic check does not take the offer away.
  act(() => emit({ ...ready, state: "checking", version: null }));
  fireEvent.click(screen.getByRole("button", { name: "Restart to update" }));
  expect(updateApply).toHaveBeenCalled();
  await waitFor(() => expect(notify).toHaveBeenCalledWith("A game is running."));

  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  expect(screen.queryByText("Doki 1.3.1 is ready")).toBeNull();
});

test("an update already ready when the window opens is shown", async () => {
  vi.mocked(updateStatus).mockResolvedValue(ready);
  vi.mocked(onUpdateStatus).mockResolvedValue(() => {});
  render(<UpdateBanner notify={() => {}} />);
  await waitFor(() => expect(screen.getByText("Doki 1.3.1 is ready")).toBeInTheDocument());
});
