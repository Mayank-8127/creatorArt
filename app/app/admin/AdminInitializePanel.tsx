"use client";

import { useCallback, useMemo, useState } from "react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { EncodedInstruction } from "./instructionUtils";
import { decodeInstruction, executeInstruction } from "./instructionUtils";

interface InitializeAccounts {
  authority: string;
  globalState: string;
  globalStateBump: number;
  treasuryVault: string;
  treasuryVaultBump: number;
  systemProgram: string;
}

interface InitializeResponse {
  instruction: EncodedInstruction;
  accounts: InitializeAccounts;
}

const DEFAULT_CLUSTER = process.env.NEXT_PUBLIC_SOLANA_CLUSTER ?? "devnet";

export function AdminInitializePanel() {
  const { connection } = useConnection();
  const { publicKey, connected, sendTransaction } = useWallet();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<InitializeAccounts | null>(null);

  const buildExplorerUrl = useMemo(() => {
    return (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=${DEFAULT_CLUSTER}`;
  }, []);

  const handleInitialize = useCallback(async () => {
    if (!publicKey) {
      setError("Connect the authority wallet before initializing.");
      return;
    }

    setError(null);
    setSignature(null);
    setAccounts(null);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/admin/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authority: publicKey.toBase58() }),
      });

      if (!response.ok) {
        let details: string | undefined;
        try {
          const payload = await response.json();
          if (payload?.error) {
            details = typeof payload.error === "string" ? payload.error : JSON.stringify(payload.error);
          }
        } catch (jsonError) {
          console.warn("Failed to parse error response", jsonError);
        }
        throw new Error(details ?? `Request failed with status ${response.status}`);
      }

      const body = (await response.json()) as InitializeResponse;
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
    } catch (transactionError) {
      console.error("Initialize transaction failed", transactionError);
      setError(transactionError instanceof Error ? transactionError.message : String(transactionError));
    } finally {
      setIsSubmitting(false);
    }
  }, [connection, publicKey, sendTransaction]);

  return (
    <section className="mx-auto flex w-full max-w-xl flex-col gap-6 rounded-2xl border border-zinc-200 bg-white p-8 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <header className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">Finalize Initialization</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Connect the authority wallet and submit the initialize transaction to set up on-chain state.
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

      <button
        type="button"
        onClick={handleInitialize}
        disabled={!connected || !publicKey || isSubmitting}
        className="inline-flex items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-emerald-900/60"
      >
        {isSubmitting ? "Submitting..." : "Initialize Program"}
      </button>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      ) : null}

      {signature ? (
        <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          <div>
            <p className="font-medium">Initialize confirmed</p>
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
              <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Global State PDA</dt>
              <dd className="break-all font-mono text-xs">{accounts.globalState}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Treasury Vault PDA</dt>
              <dd className="break-all font-mono text-xs">{accounts.treasuryVault}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Authority</dt>
              <dd className="break-all font-mono text-xs">{accounts.authority}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">System Program</dt>
              <dd className="break-all font-mono text-xs">{accounts.systemProgram}</dd>
            </div>
          </dl>
        </div>
      ) : null}
    </section>
  );
}
