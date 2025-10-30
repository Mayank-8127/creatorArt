import { NextRequest, NextResponse } from "next/server";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { z } from "zod";
import { PROGRAM_ID, USERNAME_MAX_LEN } from "@/app/lib/constants";
import { deriveGlobalStatePda, deriveInfluencerPda } from "@/app/lib/solana";
import { encodePubkey } from "@/app/lib/serialization";

const UPDATE_INFLUENCER_WALLET_DISCRIMINATOR = Buffer.from([159, 93, 32, 136, 133, 109, 154, 140]);

const bodySchema = z.object({
  authority: z.string().min(1, "authority public key is required"),
  username: z
    .string()
    .min(1, "username is required")
    .max(USERNAME_MAX_LEN, `username must be at most ${USERNAME_MAX_LEN} characters`),
  newWallet: z.string().min(1, "new wallet is required"),
});

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();
    const parsed = bodySchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    let authority: PublicKey;
    let wallet: PublicKey;
    try {
      authority = new PublicKey(parsed.data.authority);
    } catch {
      return NextResponse.json({ error: "invalid authority public key" }, { status: 400 });
    }

    try {
      wallet = new PublicKey(parsed.data.newWallet);
    } catch {
      return NextResponse.json({ error: "invalid wallet public key" }, { status: 400 });
    }

    const username = parsed.data.username.trim();
    if (username.length === 0) {
      return NextResponse.json({ error: "username must not be empty" }, { status: 400 });
    }

    const [globalStatePda, globalStateBump] = deriveGlobalStatePda();
    const [influencerPda, influencerBump] = deriveInfluencerPda(globalStatePda, username);

    const data = Buffer.concat([
      UPDATE_INFLUENCER_WALLET_DISCRIMINATOR,
      encodePubkey(wallet),
    ]);

    const instruction = new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [
        { pubkey: authority, isSigner: true, isWritable: true },
        { pubkey: globalStatePda, isSigner: false, isWritable: false },
        { pubkey: influencerPda, isSigner: false, isWritable: true },
        { pubkey: wallet, isSigner: false, isWritable: true },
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
        influencer: influencerPda.toBase58(),
        influencerBump,
        destinationWallet: wallet.toBase58(),
        systemProgram: SystemProgram.programId.toBase58(),
      },
    });
  } catch (error) {
    console.error("update influencer wallet admin endpoint error", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.flatten() }, { status: 400 });
    }
    return NextResponse.json({ error: `${error}` }, { status: 500 });
  }
}
