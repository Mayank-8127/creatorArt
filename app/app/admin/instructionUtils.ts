import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import type { WalletContextState } from "@solana/wallet-adapter-react";
import { Buffer } from "buffer";

export interface EncodedInstruction {
  programId: string;
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string;
}

export interface InstructionEnvelope {
  instruction: EncodedInstruction;
  accounts?: Record<string, unknown>;
}

export function decodeInstruction(encoded: EncodedInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(encoded.programId),
    keys: encoded.keys.map((key) => ({
      pubkey: new PublicKey(key.pubkey),
      isSigner: key.isSigner,
      isWritable: key.isWritable,
    })),
    data: Buffer.from(encoded.data, "base64"),
  });
}

export interface ExecutionResult {
  signature: string;
  blockhash: string;
  lastValidBlockHeight: number;
}

export async function executeInstruction(params: {
  connection: Connection;
  feePayer: PublicKey;
  sendTransaction: WalletContextState["sendTransaction"];
  instruction: TransactionInstruction;
  commitment?: "confirmed" | "finalized";
}): Promise<ExecutionResult> {
  const { connection, feePayer, sendTransaction, instruction, commitment = "confirmed" } = params;
  const latestBlockhash = await connection.getLatestBlockhash(commitment);
  const transaction = new Transaction({
    feePayer,
    blockhash: latestBlockhash.blockhash,
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
  }).add(instruction);

  const signature = await sendTransaction(transaction, connection, {
    preflightCommitment: commitment,
  });

  await connection.confirmTransaction(
    {
      signature,
      blockhash: latestBlockhash.blockhash,
      lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
    },
    commitment,
  );

  return {
    signature,
    blockhash: latestBlockhash.blockhash,
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
  };
}
