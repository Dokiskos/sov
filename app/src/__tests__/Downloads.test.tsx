import { expect, test, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Downloads } from "../components/Downloads";
import type { McProgress } from "../api";

let emit: (event:{payload:McProgress}) => void;
vi.mock("@tauri-apps/api/event", () => ({listen: vi.fn(async (_name, cb) => { emit = cb; return () => {}; })}));
vi.mock("../update", () => ({useUpdateStatus: () => undefined, statusText: () => ""}));
vi.mock("../api", () => ({mcProfiles: async () => [{id:"p",name:"Survival"}], mcRetry: vi.fn()}));

test("download center follows installation and clears finished entries", async () => {
  const {container} = render(<Downloads />);
  const dialog = container.querySelector("dialog")!;
  dialog.showModal = () => dialog.setAttribute("open","");
  act(() => emit({payload:{id:"p",step:"loader",percent:0}}));
  fireEvent.click(screen.getByRole("button",{name:"Download center"}));
  expect(await screen.findByText("Survival")).toBeInTheDocument();
  expect(screen.getByRole("progressbar", {name:"Survival"})).toHaveAttribute("value","0");
  act(() => emit({payload:{id:"p",step:"mods",percent:40}}));
  expect(screen.getByRole("progressbar")).toHaveAttribute("value","40");
  act(() => emit({payload:{id:"p",step:"done",percent:100}}));
  fireEvent.click(screen.getByRole("button",{name:"Clear completed"}));
  expect(screen.queryByText("Survival")).toBeNull();
});
