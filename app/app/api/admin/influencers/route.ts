import { NextRequest, NextResponse } from "next/server";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { z } from "zod";
import { DEFAULT_IMAGE_ROOT_HEX, PROGRAM_ID, USERNAME_MAX_LEN } from "@/app/lib/constants";
import { deriveGlobalStatePda, deriveInfluencerPda } from "@/app/lib/solana";
import { encodeFixedHex, encodeString } from "@/app/lib/serialization";

const ADD_INFLUENCER_DISCRIMINATOR = Buffer.from([121, 108, 73, 102, 155, 48, 68, 110]);
const DEFAULT_IMAGE_ROOT = Buffer.from(DEFAULT_IMAGE_ROOT_HEX, "hex");

const bodySchema = z.object({
  authority: z.string().min(1, "authority public key is required"),
  username: z
    .string()
    .min(1, "username is required")
    .max(USERNAME_MAX_LEN, `username must be at most ${USERNAME_MAX_LEN} characters`),
  imageHash: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "image hash must be 64 hex characters")
    .optional(),
});

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();
    const parsed = bodySchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    let authority: PublicKey;
    try {
      authority = new PublicKey(parsed.data.authority);
    } catch {
      return NextResponse.json({ error: "invalid authority public key" }, { status: 400 });
    }

    const username = parsed.data.username.trim();
    if (username.length === 0) {
      return NextResponse.json({ error: "username must not be empty" }, { status: 400 });
    }

    const imageRoot = parsed.data.imageHash
      ? encodeFixedHex(parsed.data.imageHash, 32)
      : DEFAULT_IMAGE_ROOT;

    const [globalStatePda, globalStateBump] = deriveGlobalStatePda();
    const [influencerPda, influencerBump] = deriveInfluencerPda(globalStatePda, username);

    const data = Buffer.concat([
      ADD_INFLUENCER_DISCRIMINATOR,
      encodeString(username),
      imageRoot,
    ]);

    const instruction = new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [
        { pubkey: authority, isSigner: true, isWritable: true },
        { pubkey: globalStatePda, isSigner: false, isWritable: false },
        { pubkey: influencerPda, isSigner: false, isWritable: true },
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
        systemProgram: SystemProgram.programId.toBase58(),
      },
    });
  } catch (error) {
    console.error("add influencer admin endpoint error", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.flatten() }, { status: 400 });
    }
    return NextResponse.json({ error: `${error}` }, { status: 500 });
  }
}
