"use client";

import { FormEvent, useCallback, useMemo, useState } from "react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { EncodedInstruction } from "./instructionUtils";
import { decodeInstruction, executeInstruction } from "./instructionUtils";

interface AddInfluencerAccounts {
  authority: string;
  globalState: string;
  globalStateBump: number;
  influencer: string;
  influencerBump: number;
  systemProgram: string;
}

interface AddInfluencerResponse {
  instruction: EncodedInstruction;
  accounts: AddInfluencerAccounts;
}

const DEFAULT_CLUSTER = process.env.NEXT_PUBLIC_SOLANA_CLUSTER ?? "devnet";

export function AdminAddInfluencerPanel() {
  const { connection } = useConnection();
  const { publicKey, connected, sendTransaction } = useWallet();

  const [username, setUsername] = useState("");
  const [imageHash, setImageHash] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<AddInfluencerAccounts | null>(null);

  const buildExplorerUrl = useMemo(() => {
    return (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=${DEFAULT_CLUSTER}`;
  }, []);

  const handleSubmit = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!publicKey) {
      setError("Connect the authority wallet before submitting this action.");
      return;
    }

    setError(null);
    setSignature(null);
    setAccounts(null);
    setIsSubmitting(true);

    try {
      const trimmedUsername = username.trim();
      const trimmedImageHash = imageHash.trim();

      const payload: Record<string, string> = {
        authority: publicKey.toBase58(),
        username: trimmedUsername,
      };

      if (trimmedImageHash.length > 0) {
        payload.imageHash = trimmedImageHash.toLowerCase();
      }

      const response = await fetch("/api/admin/influencers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        let details: string | undefined;
        try {
          const body = await response.json();
          if (body?.error) {
            details = typeof body.error === "string" ? body.error : JSON.stringify(body.error);
          }
        } catch (jsonError) {
          console.warn("Failed to parse error response", jsonError);
        }
        throw new Error(details ?? `Request failed with status ${response.status}`);
      }

      const body = (await response.json()) as AddInfluencerResponse;
      const instruction = decodeInstruction(body.instruction);

      const result = await executeInstruction({
        connection,
        feePayer: publicKey,
        sendTransaction,
        instruction,
        commitment: "confirmed",
      });

      setSignature(result.signature);
      setAccounts(body.accounts ?? null);
    } catch (submitError) {
      console.error("Add influencer transaction failed", submitError);
      setError(submitError instanceof Error ? submitError.message : String(submitError));
    } finally {
      setIsSubmitting(false);
    }
  }, [connection, publicKey, sendTransaction, username, imageHash]);

  return (
    <section className="mx-auto flex w-full max-w-xl flex-col gap-6 rounded-2xl border border-zinc-200 bg-white p-8 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <header className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">Add Influencer</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Creates a new on-chain influencer account and stores a default image hash if provided.
        </p>
      </header>

      <div className="flex flex-col gap-3">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Authority Wallet</span>
        <WalletMultiButton />
        {connected && publicKey ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Connected as <span className="font-mono">{publicKey.toBase58()}</span>
          </p>
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Wallet not connected</p>
        )}
      </div>

      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-700 dark:text-zinc-200">Username</span>
          <input
            type="text"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="influencer handle"
            className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 transition focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-50"
            required
            autoComplete="off"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-700 dark:text-zinc-200">Image Hash (optional)</span>
          <input
            type="text"
            value={imageHash}
            onChange={(event) => setImageHash(event.target.value)}
            placeholder="64-character hex image hash"
            className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 transition focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-50"
            autoComplete="off"
            pattern="^[0-9a-fA-F]{64}$"
          />
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Leave blank to use the default zero hash.</span>
        </label>

        <button
          type="submit"
          disabled={!connected || !publicKey || isSubmitting}
          className="inline-flex items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-emerald-900/60"
        >
          {isSubmitting ? "Submitting..." : "Create Influencer"}
        </button>
      </form>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      ) : null}

      {signature ? (
        <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          <div>
            <p className="font-medium">Influencer created</p>
            <p className="mt-1 break-all font-mono text-xs">{signature}</p>
          </div>
          <a
            href={buildExplorerUrl(signature)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 underline-offset-4 hover:underline dark:text-emerald-200"
          >
            View on Solana Explorer
          </a>
        </div>
      ) : null}

      {accounts ? (
        <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-200">
          <p className="font-medium">Derived Accounts</p>
          <dl className="grid grid-cols-1 gap-2">
            <div>
              <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Influencer PDA</dt>
              <dd className="break-all font-mono text-xs">{accounts.influencer}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Global State PDA</dt>
              <dd className="break-all font-mono text-xs">{accounts.globalState}</dd>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Influencer Bump</dt>
                <dd className="font-mono text-xs">{accounts.influencerBump}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Global State Bump</dt>
                <dd className="font-mono text-xs">{accounts.globalStateBump}</dd>
              </div>
            </div>
          </dl>
        </div>
      ) : null}
    </section>
  );
}
