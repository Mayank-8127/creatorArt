import { NextRequest, NextResponse } from "next/server";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { z } from "zod";
import { PROGRAM_ID } from "@/app/lib/constants";
import { deriveGlobalStatePda, deriveTreasuryPda } from "@/app/lib/solana";
import { encodeU64 } from "@/app/lib/serialization";

const WITHDRAW_TREASURY_DISCRIMINATOR = Buffer.from([40, 63, 122, 158, 144, 216, 83, 96]);

const bodySchema = z.object({
  authority: z.string().min(1, "authority public key is required"),
  recipient: z.string().min(1, "recipient public key is required"),
  amountLamports: z.string().min(1, "amount is required"),
});

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();
    const parsed = bodySchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    let authority: PublicKey;
    let recipient: PublicKey;
    try {
      authority = new PublicKey(parsed.data.authority);
    } catch {
      return NextResponse.json({ error: "invalid authority public key" }, { status: 400 });
    }

    try {
      recipient = new PublicKey(parsed.data.recipient);
    } catch {
      return NextResponse.json({ error: "invalid recipient public key" }, { status: 400 });
    }

    let lamports: bigint;
    try {
      lamports = BigInt(parsed.data.amountLamports);
    } catch {
      return NextResponse.json({ error: "amount must be an integer string" }, { status: 400 });
    }

    if (lamports <= BigInt(0)) {
      return NextResponse.json({ error: "amount must be greater than zero" }, { status: 400 });
    }

    const [globalStatePda, globalStateBump] = deriveGlobalStatePda();
    const [treasuryVaultPda, treasuryVaultBump] = deriveTreasuryPda(globalStatePda);

    const data = Buffer.concat([
      WITHDRAW_TREASURY_DISCRIMINATOR,
      encodeU64(lamports),
    ]);

    const instruction = new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [
        { pubkey: authority, isSigner: true, isWritable: true },
        { pubkey: globalStatePda, isSigner: false, isWritable: false },
        { pubkey: treasuryVaultPda, isSigner: false, isWritable: true },
        { pubkey: recipient, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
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
        authority: authority.toBase58(),
        globalState: globalStatePda.toBase58(),
        globalStateBump,
        treasuryVault: treasuryVaultPda.toBase58(),
        treasuryVaultBump,
        recipient: recipient.toBase58(),
        systemProgram: SystemProgram.programId.toBase58(),
      },
    });
  } catch (error) {
    console.error("withdraw treasury admin endpoint error", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.flatten() }, { status: 400 });
    }
    return NextResponse.json({ error: `${error}` }, { status: 500 });
  }
}
