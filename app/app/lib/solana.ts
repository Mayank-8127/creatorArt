import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { env } from "./env";
import { PROGRAM_ID, GLOBAL_STATE_SEED, TREASURY_SEED, INFLUENCER_SEED } from "./constants";

let cachedConnection: Connection | null = null;

export function getConnection(): Connection {
  if (!cachedConnection) {
    cachedConnection = new Connection(env.solanaRpcUrl, "confirmed");
  }
  return cachedConnection;
}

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

export async function prepareTransaction(
  instruction: TransactionInstruction,
  feePayer: PublicKey,
  connectionOverride?: Connection,
): Promise<Transaction> {
  const connection = connectionOverride ?? getConnection();
  const blockhash = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer,
    blockhash: blockhash.blockhash,
    lastValidBlockHeight: blockhash.lastValidBlockHeight,
  });
  tx.add(instruction);
  return tx;
}
