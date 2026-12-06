// Runs the bot off the UI thread so the board and clocks stay responsive while it thinks.
import { bestMove, type Level } from "./bot";
import { parseFen } from "./rules";

self.onmessage = (e: MessageEvent<{ fen: string; level: Level; ms: number }>) => {
  const { fen, level, ms } = e.data;
  postMessage(bestMove(parseFen(fen), level, Math.random, ms));
};
