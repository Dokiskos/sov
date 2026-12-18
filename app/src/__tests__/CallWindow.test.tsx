import { afterEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { CallWindow } from "../components/CallWindow";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

// jsdom has no WebRTC: a stand-in that only records what the window does with it
class FakePc {
  static made: FakePc[] = [];
  tracks: unknown[] = [];
  closed = false;
  connectionState = "new";
  signalingState = "stable";
  constructor() {
    FakePc.made.push(this);
  }
  addTrack(tr: unknown) {
    this.tracks.push(tr);
    return {};
  }
  close() {
    this.closed = true;
  }
}
const track = { kind: "audio", enabled: true, stop: vi.fn() };
vi.stubGlobal("RTCPeerConnection", FakePc);
Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] })) }, configurable: true });
afterEach(() => {
  vi.mocked(invoke).mockReset();
  localStorage.clear();
  FakePc.made = [];
});

const me = "a".repeat(16);
const bob = "b".repeat(16);
const id = "c".repeat(16);
const view = { id, group: null, host: { id: bob, name: "Bob" }, members: [{ id: bob, name: "Bob", avatar: null }], ended: false };
const mock = () =>
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as { action?: string };
    if (cmd === "friends_me") return { name: "Doki", code: "X", id: me };
    if (cmd === "call_api" && a.action === "") return view;
    if (cmd === "call_api" && a.action === "join") return { ...view, members: [...view.members, { id: me, name: "Doki", avatar: null }] };
    if (cmd === "call_api" && a.action === "poll") return { members: [], signals: [] };
    return undefined;
  });

test("an incoming call: decline stops it ringing here", async () => {
  mock();
  render(<CallWindow id={id} ringing />);
  expect(await screen.findByText("Bob")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Decline" }));
  expect(invoke).toHaveBeenCalledWith("call_close", { id, decline: true });
});

test("accepting shows the IP notice once, joins with the mic, and mute and hang up work", async () => {
  mock();
  render(<CallWindow id={id} ringing />);
  fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
  expect(screen.getByText(/they can see your IP address/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Join call" }));
  expect(await screen.findByText("Doki")).toBeInTheDocument();
  expect(localStorage.getItem("sov-call-ip-ok")).toBe("1");
  expect(invoke).toHaveBeenCalledWith("call_api", { id, action: "join" });
  // one connection, to Bob, carrying my microphone
  expect(FakePc.made).toHaveLength(1);
  expect(FakePc.made[0].tracks).toEqual([track]);
  fireEvent.click(screen.getByRole("button", { name: /Mute/ }));
  expect(track.enabled).toBe(false);
  // the poll says Bob left: his connection closes
  await waitFor(() => expect(FakePc.made[0].closed).toBe(true), { timeout: 3000 });
  fireEvent.click(screen.getByRole("button", { name: "Hang up" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("call_close", { id, decline: false }));
  expect(invoke).toHaveBeenCalledWith("call_api", { id, action: "leave" });
  expect(track.stop).toHaveBeenCalled();
});

test("sound off goes out with the poll, and others' mic and sound state shows", async () => {
  localStorage.setItem("sov-call-ip-ok", "1");
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as { action?: string };
    if (cmd === "friends_me") return { name: "Doki", code: "X", id: me };
    if (cmd === "call_api" && a.action === "") return view;
    if (cmd === "call_api" && a.action === "join") return { ...view, members: [...view.members, { id: me, name: "Doki", avatar: null }] };
    if (cmd === "call_api" && a.action === "poll")
      return { members: [{ id: bob, name: "Bob", avatar: null, muted: true, deafened: false, speaking: false }, { id: me, name: "Doki", avatar: null }], signals: [] };
    return undefined;
  });
  render(<CallWindow id={id} ringing />);
  fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
  expect(await screen.findByText("Doki")).toBeInTheDocument();
  // Bob's own poll said his mic is off
  expect(await screen.findByText("Muted", {}, { timeout: 3000 })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Sound off/ }));
  expect(screen.getByText("Sound is off")).toBeInTheDocument();
  await waitFor(
    () => expect(invoke).toHaveBeenCalledWith("call_api", expect.objectContaining({ id, action: "poll", deafened: true, speaking: false })),
    { timeout: 3000 },
  );
  expect(screen.getByRole("button", { name: /Sound on/ })).toBeInTheDocument();
});
