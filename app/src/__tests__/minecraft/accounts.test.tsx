import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, renderHook, act, screen } from "@testing-library/react";
import { AccountSwitcher } from "../../components/minecraft/AccountChoice";
import { atLeast120, useAccounts } from "../../components/minecraft/accounts";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));
beforeEach(() => localStorage.clear());

test("QuickPlay starts at 1.20", () => {
  for (const v of ["1.20", "1.21.1", "26.3"]) expect(atLeast120(v)).toBe(true);
  for (const v of ["1.19.4", "1.16.5", "1.8.9", "24w14a"]) expect(atLeast120(v)).toBe(false);
});

test("names are validated, saved, selected and removed; old profile names stay listed", () => {
  const old = profile({ offline_name: "Old_1" });
  const { result } = renderHook(() => useAccounts([old]));
  expect(result.current.names).toEqual(["Old_1"]);
  expect(result.current.active).toBeNull();
  act(() => { expect(result.current.add("bad name")).toBe(false); });
  act(() => { expect(result.current.add("Ava_01")).toBe(true); });
  expect(result.current.active).toBe("Ava_01");
  expect(JSON.parse(localStorage.getItem("sov-mc-accounts")!)).toEqual({ names: ["Ava_01"], active: "Ava_01" });
  act(() => result.current.remove("Ava_01"));
  expect(result.current.names).toEqual(["Old_1"]);
  expect(result.current.active).toBeNull();
  act(() => result.current.select("Old_1"));
  expect(result.current.active).toBe("Old_1");
});

test("the switcher labels Microsoft clearly and adds a validated offline name", () => {
  function Host() {
    return <AccountSwitcher accounts={useAccounts([])} />;
  }
  render(<Host />);
  fireEvent.click(screen.getByRole("button", { name: "Account" }));
  expect(screen.getByText("Official Minecraft Launcher")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add offline account" }));
  const add = screen.getByRole("button", { name: "Add" });
  const field = screen.getByLabelText("Player name");
  fireEvent.change(field, { target: { value: "no way" } });
  expect(add).toBeDisabled();
  fireEvent.change(field, { target: { value: "Ava_01" } });
  fireEvent.click(add);
  expect(screen.getByRole("button", { name: "Account" })).toHaveTextContent("Offline · Ava_01");
});

test("the account manager confirms removal and Escape preserves the selection", () => {
  localStorage.setItem("sov-mc-accounts", JSON.stringify({ names: ["Sky_42"], active: "Sky_42" }));
  function Host() {
    return <AccountSwitcher accounts={useAccounts([])} />;
  }
  render(<Host />);
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("Account"));
  fireEvent.click(button("Manage accounts"));
  fireEvent.click(button("Remove Sky_42"));
  fireEvent.keyDown(button("Cancel"), { key: "Escape" });
  expect(button("Remove Sky_42")).toBeEnabled();
  expect(button("Account")).toHaveTextContent("Sky_42");
  fireEvent.click(button("Remove Sky_42"));
  fireEvent.click(button("Remove"));
  expect(button("Account")).toHaveTextContent("Microsoft");
  expect(JSON.parse(localStorage.getItem("sov-mc-accounts")!)).toEqual({ names: [], active: null });
  fireEvent.keyDown(window, { key: "Escape" });
  expect(button("Account")).toHaveFocus();
});
