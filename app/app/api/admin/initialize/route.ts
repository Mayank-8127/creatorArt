import { NextRequest, NextResponse } from "next/server";
import { SystemProgram, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { z } from "zod";
import { deriveGlobalStatePda, deriveTreasuryPda } from "@/app/lib/solana";
import { PROGRAM_ID } from "@/app/lib/constants";

const bodySchema = z.object({
  authority: z.string().min(1, "authority public key is required"),
});

const INITIALIZE_DISCRIMINATOR = Buffer.from([175, 175, 109, 31, 13, 152, 155, 237]);

export async function POST(req: NextRequest) {
  try {
    let payload: unknown;
    try {
      payload = await req.json();
    } catch {
      return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
    }

    const parsedBody = bodySchema.safeParse(payload);
    if (!parsedBody.success) {
      return NextResponse.json({ error: parsedBody.error.flatten() }, { status: 400 });
    }

    let authorityPubkey: PublicKey;
    try {
      authorityPubkey = new PublicKey(parsedBody.data.authority);
    } catch {
      return NextResponse.json({ error: "invalid authority public key" }, { status: 400 });
    }

    const [globalStatePda, globalStateBump] = deriveGlobalStatePda();
    const [treasuryVaultPda, treasuryVaultBump] = deriveTreasuryPda(globalStatePda);

    const instruction = new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [
        { pubkey: authorityPubkey, isSigner: true, isWritable: true },
        { pubkey: globalStatePda, isSigner: false, isWritable: true },
        { pubkey: treasuryVaultPda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: INITIALIZE_DISCRIMINATOR,
    });

    return NextResponse.json({
      instruction: {
        programId: instruction.programId.toBase58(),
        keys: instruction.keys.map((key) => ({
          pubkey: key.pubkey.toBase58(),
          isSigner: key.isSigner,
          isWritable: key.isWritable,
        })),
        data: Buffer.from(instruction.data).toString("base64"),
      },
      accounts: {
        authority: authorityPubkey.toBase58(),
        globalState: globalStatePda.toBase58(),
        globalStateBump,
        treasuryVault: treasuryVaultPda.toBase58(),
        treasuryVaultBump,
        systemProgram: SystemProgram.programId.toBase58(),
      },
    });
  } catch (error) {
    console.error("initialize admin endpoint error", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.flatten() }, { status: 400 });
    }
    return NextResponse.json({ error: `${error}` }, { status: 500 });
  }
}
