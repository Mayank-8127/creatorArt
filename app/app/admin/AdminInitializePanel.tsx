"use client";

import { useCallback, useMemo, useState } from "react";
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
    <section className="flex h-full w-full flex-col gap-6 rounded-2xl border border-slate-700 bg-slate-950/80 p-8 shadow-[0_0_30px_rgba(14,116,144,0.18)]">
      <header className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold text-white">Finalize Initialization</h2>
        <p className="text-sm text-cyan-100/70">Submit the initialization transaction to set up on-chain state.</p>
      </header>

      <div className="flex flex-1 flex-col gap-4">
        {error ? (
          <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200/90">
            {error}
          </div>
        ) : null}

        {signature ? (
          <div className="space-y-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
            <div>
              <p className="font-medium">Initialize confirmed</p>
              <p className="mt-1 break-all font-mono text-xs">{signature}</p>
            </div>
            <a
              href={buildExplorerUrl(signature)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-100 underline-offset-4 hover:underline"
            >
              View on Solana Explorer
            </a>
          </div>
        ) : null}

        {accounts ? (
          <div className="space-y-2 rounded-md border border-slate-700 bg-slate-950/60 px-4 py-3 text-sm text-cyan-100/70">
            <p className="font-medium text-cyan-100">Derived Accounts</p>
            <dl className="grid grid-cols-1 gap-2">
              <div>
                <dt className="text-xs uppercase tracking-wide text-cyan-200/50">Global State PDA</dt>
                <dd className="break-all font-mono text-xs">{accounts.globalState}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-cyan-200/50">Treasury Vault PDA</dt>
                <dd className="break-all font-mono text-xs">{accounts.treasuryVault}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-cyan-200/50">Authority</dt>
                <dd className="break-all font-mono text-xs">{accounts.authority}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-cyan-200/50">System Program</dt>
                <dd className="break-all font-mono text-xs">{accounts.systemProgram}</dd>
              </div>
            </dl>
          </div>
        ) : null}

        <button
          type="button"
          onClick={handleInitialize}
          disabled={!connected || !publicKey || isSubmitting}
          className="mt-auto inline-flex items-center justify-center rounded-md bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:bg-cyan-400/40"
        >
          {isSubmitting ? "Submitting..." : "Initialize Program"}
        </button>
      </div>
    </section>
  );
}
