import { PublicKey } from "@solana/web3.js";
import { env } from "./env";

export const PROGRAM_ID = new PublicKey(env.programId);
export const GLOBAL_STATE_SEED = Buffer.from("global_state");
export const TREASURY_SEED = Buffer.from("treasury");
export const INFLUENCER_SEED = Buffer.from("influencer");

export const USERNAME_MAX_LEN = 32;
export const PRICE_STEP_CHANGE_COUNT = 100_000;
export const MIN_PRICE_LAMPORTS = BigInt(10_000_000); // 0.01 SOL
export const MAX_PRICE_LAMPORTS = BigInt(100_000_000); // 0.10 SOL
export const TREASURY_BPS = BigInt(2_000);
export const BPS_DENOMINATOR = BigInt(10_000);

export const DEFAULT_CANVAS_SIDE = 64;
export const DEFAULT_TREE_DEPTH = 12;
