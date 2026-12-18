import { useEffect, useRef, useState } from "react";
import { callClose, callJoin, callLeave, callPoll, callSignal, callView, friendsMe, type CallView } from "../api";
import { t } from "../i18n";
import { Avatar } from "./FriendsPage";
import { rmsLevel, VoiceActivity } from "../voiceActivity";
import "./call.css";

// shortcut: STUN only, no TURN relay, so some networks (e.g. carrier NAT) can't connect; add server-issued TURN credentials if that bites
const ICE: RTCIceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const IP_KEY = "sov-call-ip-ok";
const RING_FOR = 45000;

type Member = CallView["members"][number];
type Peer = { pc: RTCPeerConnection; polite: boolean; making: boolean; ignore: boolean; audio: HTMLAudioElement; screen?: RTCRtpSender };
type Signal = { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };

/** The call's own window (it stays when the main window closes for a game): ringing, then the call. */
export function CallWindow({ id, ringing }: { id: string; ringing: boolean }) {
  const [phase, setPhase] = useState<"ring" | "ask" | "in" | "over">(ringing ? "ring" : "ask");
  const [view, setView] = useState<CallView | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [states, setStates] = useState<Record<string, RTCPeerConnectionState>>({});
  const [videos, setVideos] = useState<Record<string, MediaStream>>({});
  const [muted, setMuted] = useState(false);
  // sound off: I hear no one, and my mic is off too
  const [deafened, setDeafened] = useState(false);
  const [talking, setTalking] = useState<Record<string, boolean>>({});
  const state = useRef({ muted: false, deafened: false, speaking: false });
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const me = useRef("");
  const mic = useRef<MediaStream | null>(null);
  const screen = useRef<MediaStream | null>(null);
  const peers = useRef(new Map<string, Peer>());

  const send = (to: string, s: Signal) => callSignal(id, to, JSON.stringify(s)).catch(() => {});

  function peer(other: string): Peer {
    const old = peers.current.get(other);
    if (old) return old;
    const pc = new RTCPeerConnection({ iceServers: ICE });
    // perfect negotiation: on a clash the "polite" side gives way
    const p: Peer = { pc, polite: me.current > other, making: false, ignore: false, audio: new Audio() };
    p.audio.autoplay = true;
    p.audio.muted = state.current.deafened;
    peers.current.set(other, p);
    mic.current?.getTracks().forEach((tr) => pc.addTrack(tr, mic.current!));
    const sc = screen.current?.getVideoTracks()[0];
    if (sc) p.screen = pc.addTrack(sc, screen.current!);
    pc.ontrack = ({ track, streams }) => {
      const stream = streams[0] ?? new MediaStream([track]);
      if (track.kind === "audio") {
        p.audio.srcObject = stream;
        p.audio.play().catch(() => {});
        return;
      }
      const drop = () => setVideos(({ [other]: _, ...rest }) => rest);
      track.onended = drop;
      stream.onremovetrack = drop;
      setVideos((v) => ({ ...v, [other]: stream }));
    };
    pc.onicecandidate = ({ candidate }) => candidate && send(other, { candidate: candidate.toJSON() });
    pc.onnegotiationneeded = async () => {
      try {
        p.making = true;
        await pc.setLocalDescription();
        send(other, { description: pc.localDescription!.toJSON() });
      } catch {
        // the next signal settles it
      } finally {
        p.making = false;
      }
    };
    pc.onconnectionstatechange = () => setStates((s) => ({ ...s, [other]: pc.connectionState }));
    return p;
  }

  function drop(other: string) {
    const p = peers.current.get(other);
    if (!p) return;
    p.pc.close();
    p.audio.srcObject = null;
    peers.current.delete(other);
    setVideos(({ [other]: _, ...rest }) => rest);
  }

  async function handle(from: string, s: Signal) {
    const p = peer(from);
    if (s.description) {
      const clash = s.description.type === "offer" && (p.making || p.pc.signalingState !== "stable");
      p.ignore = !p.polite && clash;
      if (p.ignore) return;
      await p.pc.setRemoteDescription(s.description);
      if (s.description.type === "offer") {
        await p.pc.setLocalDescription();
        send(from, { description: p.pc.localDescription!.toJSON() });
      }
    } else if (s.candidate) {
      await p.pc.addIceCandidate(s.candidate).catch(() => {});
    }
  }

  function sync(ms: Member[]) {
    setMembers(ms);
    const here = new Set(ms.map((m) => m.id));
    for (const m of ms) if (m.id !== me.current) peer(m.id);
    for (const other of [...peers.current.keys()]) if (!here.has(other)) drop(other);
  }

  async function join() {
    localStorage.setItem(IP_KEY, "1");
    setPhase("in");
    try {
      mic.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      me.current = (await friendsMe())?.id ?? ""; // set last: polling waits for it
    } catch {
      return setError(t("SOV couldn't use your microphone."));
    }
    try {
      const v = await callJoin(id);
      setView(v);
      sync(v.members);
    } catch (e) {
      setError(t(String(e)));
    }
  }

  function stopShare() {
    const s = screen.current;
    if (!s) return;
    screen.current = null;
    s.getTracks().forEach((tr) => tr.stop());
    for (const p of peers.current.values()) if (p.screen) (p.pc.removeTrack(p.screen), (p.screen = undefined));
    setSharing(false);
  }
  async function share() {
    if (screen.current) return stopShare();
    try {
      screen.current = await navigator.mediaDevices.getDisplayMedia({ video: { height: 720, frameRate: 15 }, audio: false });
    } catch {
      return; // the picker was closed
    }
    const tr = screen.current.getVideoTracks()[0];
    tr.onended = stopShare; // stopped from the system's own bar
    for (const p of peers.current.values()) p.screen = p.pc.addTrack(tr, screen.current);
    setSharing(true);
  }

  function hangUp() {
    stopShare();
    for (const other of [...peers.current.keys()]) drop(other);
    mic.current?.getTracks().forEach((tr) => tr.stop());
    callLeave(id)
      .catch(() => {})
      .finally(() => callClose(id));
  }

  // ringing: who calls, and a missed call stops after a while
  useEffect(() => {
    callView(id)
      .then(setView)
      .catch(() => setPhase("over"));
    if (phase !== "ring") return;
    const timer = setTimeout(() => callClose(id, true), RING_FOR);
    return () => clearTimeout(timer);
  }, [id, phase === "ring"]); // eslint-disable-line react-hooks/exhaustive-deps

  // started here: straight in, once the IP notice has been seen
  useEffect(() => {
    if (!ringing && localStorage.getItem(IP_KEY)) join();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // in the call: who is here, and the setup the others sent (handled in order)
  useEffect(() => {
    if (phase !== "in") return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || !me.current) return;
      busy = true;
      try {
        const r = await callPoll(id, state.current);
        sync(r.members);
        for (const s of r.signals) await handle(s.from, JSON.parse(s.data)).catch(() => {});
      } catch (e) {
        if (String(e).includes("not in this call")) setPhase("over");
      } finally {
        busy = false;
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      for (const p of peers.current.values()) p.pc.close();
      mic.current?.getTracks().forEach((tr) => tr.stop());
      screen.current?.getTracks().forEach((tr) => tr.stop());
    },
    [],
  );
  useEffect(() => {
    mic.current?.getAudioTracks().forEach((tr) => (tr.enabled = !muted && !deafened));
    for (const p of peers.current.values()) p.audio.muted = deafened;
    state.current = { ...state.current, muted, deafened };
  }, [muted, deafened]);

  // who is talking: me from my mic's level, the others from the level of the sound that reaches me
  useEffect(() => {
    if (phase !== "in") return;
    let ctx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    const meVa = new VoiceActivity();
    const them = new Map<string, VoiceActivity>();
    const buf = new Uint8Array(512);
    const timer = setInterval(() => {
      const at = performance.now();
      if (!analyser && mic.current && typeof AudioContext !== "undefined") {
        try {
          ctx = new AudioContext();
          analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          ctx.createMediaStreamSource(mic.current).connect(analyser);
        } catch {
          analyser = null;
        }
      }
      const next: Record<string, boolean> = {};
      if (analyser) {
        analyser.getByteTimeDomainData(buf);
        const on = meVa.update(rmsLevel(buf), at) && !state.current.muted && !state.current.deafened;
        state.current.speaking = on;
        next[me.current] = on;
      }
      for (const [other, p] of peers.current) {
        const level = p.pc.getReceivers?.()?.find((r) => r.track?.kind === "audio")?.getSynchronizationSources?.()[0]?.audioLevel ?? 0;
        let va = them.get(other);
        if (!va) them.set(other, (va = new VoiceActivity()));
        next[other] = va.update(level, at);
      }
      setTalking((old) => (Object.keys(next).length === Object.keys(old).length && Object.entries(next).every(([k, v]) => old[k] === v) ? old : next));
    }, 120);
    return () => {
      clearInterval(timer);
      ctx?.close().catch(() => {});
    };
  }, [phase]);

  const who = view ? (view.group ? `${view.host.name} · ${view.group}` : view.host.name) : "";
  const joined = phase === "in" && members.some(m => m.id === me.current);
  const peerName = view?.group || members.find(m => m.id !== me.current)?.name || t("Voice call");
  useEffect(() => {
    if (!joined || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("sov-call");
    const report = () => channel.postMessage({ id, name: peerName, muted, sharing });
    channel.onmessage = ({ data }) => {
      if (data === "status") report();
      else if (data?.id === id && data.action === "mute") setMuted(m => !m);
      else if (data?.id === id && data.action === "stop") stopShare();
    };
    report();
    return () => channel.close();
  }, [joined, id, peerName, muted, sharing]);
  useEffect(() => {
    if (phase === "over") stopShare();
  }, [phase]);
  const stateText = (m: Member) => {
    if (m.id === me.current) return deafened ? t("Sound is off") : muted ? t("Muted") : t("You");
    if (m.deafened) return t("Sound is off");
    if (m.muted) return t("Muted");
    const s = states[m.id];
    return s === "connected" ? t("Connected") : s === "failed" ? t("Couldn't connect") : t("Connecting…");
  };

  return (
    <section className="dc call-win">
      {phase === "ring" ? (
        <div className="call-center">
          <span className="call-pulse">📞</span>
          <b>{who}</b>
          <small>{t("is calling you")}</small>
          <span className="call-btns">
            <button className="call-btn ok" onClick={() => (localStorage.getItem(IP_KEY) ? join() : setPhase("ask"))}>
              {t("Accept")}
            </button>
            <button className="call-btn end" onClick={() => callClose(id, true)}>
              {t("Decline")}
            </button>
          </span>
        </div>
      ) : phase === "ask" ? (
        <div className="call-center">
          <b>{t("Before your first call")}</b>
          <p>{t("Calls connect your PC directly to your friends' PCs, so they can see your IP address. Sound and screen go from PC to PC; SOV's server never gets them.")}</p>
          <span className="call-btns">
            <button className="call-btn ok" onClick={join}>
              {t("Join call")}
            </button>
            <button className="call-btn" onClick={() => callClose(id)}>
              {t("Cancel")}
            </button>
          </span>
        </div>
      ) : phase === "over" ? (
        <div className="call-center">
          <b>{t("This call has ended")}</b>
          <button className="call-btn" onClick={() => callClose(id)}>
            {t("Close")}
          </button>
        </div>
      ) : (
        <>
          <header className="call-head">
            <b>{who || t("Call")}</b>
            {error && <small className="call-err">{error}</small>}
            {!error && members.length < 2 && <small>{t("Waiting for others…")}</small>}
          </header>
          {!!Object.keys(videos).length && (
            <div className="call-videos">
              {Object.entries(videos).map(([k, s]) => (
                <video key={k} autoPlay playsInline muted aria-label={t("{name}'s screen", { name: members.find((m) => m.id === k)?.name ?? "?" })} ref={(el) => void (el && el.srcObject !== s && (el.srcObject = s))} />
              ))}
            </div>
          )}
          <ul className="call-people">
            {members.map((m) => (
              <li key={m.id} className={[states[m.id] === "failed" && "failed", talking[m.id] && "talking"].filter(Boolean).join(" ") || undefined} aria-label={talking[m.id] ? t("{name} is talking", { name: m.name }) : undefined}>
                <Avatar name={m.name} size={40} id={m.id} pic={m.avatar} />
                <span>
                  <b>{m.name}</b>
                  <small>{stateText(m)}</small>
                </span>
              </li>
            ))}
          </ul>
          {sharing && <small className="call-sharing">{t("You're sharing your screen")}</small>}
          <footer className="call-btns">
            <button className={`call-btn${muted ? " on" : ""}`} aria-pressed={muted} onClick={() => setMuted(!muted)} disabled={!mic.current}>
              {muted ? `🔇 ${t("Unmute")}` : `🎙 ${t("Mute")}`}
            </button>
            <button className={`call-btn${deafened ? " on" : ""}`} aria-pressed={deafened} onClick={() => setDeafened(!deafened)} disabled={!mic.current}>
              {deafened ? `🔈 ${t("Sound on")}` : `🎧 ${t("Sound off")}`}
            </button>
            <button className={`call-btn${sharing ? " on" : ""}`} aria-pressed={sharing} onClick={share} disabled={!mic.current}>
              {sharing ? t("Stop sharing") : `🖥 ${t("Share screen")}`}
            </button>
            <button className="call-btn end" onClick={hangUp}>
              {t("Hang up")}
            </button>
          </footer>
        </>
      )}
    </section>
  );
}
