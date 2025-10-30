import { z } from "zod";

const schema = z.object({
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  MONGODB_DB: z.string().default("creatorart"),
  SOLANA_RPC_URL: z.string().min(1, "SOLANA_RPC_URL is required"),
  CREATORART_PROGRAM_ID: z.string().min(1, "CREATORART_PROGRAM_ID is required"),
});

const parsed = schema.parse({
  MONGODB_URI: process.env.MONGODB_URI,
  MONGODB_DB: process.env.MONGODB_DB,
  SOLANA_RPC_URL: process.env.SOLANA_RPC_URL,
  CREATORART_PROGRAM_ID: process.env.CREATORART_PROGRAM_ID,
});

export const env = {
  mongodbUri: parsed.MONGODB_URI,
  mongodbDb: parsed.MONGODB_DB,
  solanaRpcUrl: parsed.SOLANA_RPC_URL,
  programId: parsed.CREATORART_PROGRAM_ID,
} as const;

export type AppEnv = typeof env;
