import { PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";

const PROGRAM_ID_STRING = process.env.NEXT_PUBLIC_CREATORART_PROGRAM_ID;

if (!PROGRAM_ID_STRING) {
  throw new Error("NEXT_PUBLIC_CREATORART_PROGRAM_ID is not defined");
}

export const PROGRAM_ID = new PublicKey(PROGRAM_ID_STRING);

const GLOBAL_STATE_SEED = Buffer.from("global_state");
const TREASURY_SEED = Buffer.from("treasury");
const INFLUENCER_SEED = Buffer.from("influencer");

export function deriveGlobalStatePda(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([GLOBAL_STATE_SEED], PROGRAM_ID);
}

export function deriveTreasuryPda(globalState: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([TREASURY_SEED, globalState.toBuffer()], PROGRAM_ID);
}

export function deriveInfluencerPda(globalState: PublicKey, username: string): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [INFLUENCER_SEED, globalState.toBuffer(), Buffer.from(username)],
    PROGRAM_ID,
  );
}
