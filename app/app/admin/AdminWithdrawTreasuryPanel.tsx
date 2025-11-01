"use client";

import { FormEvent, useCallback, useMemo, useState } from "react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { EncodedInstruction } from "./instructionUtils";
import { decodeInstruction, executeInstruction } from "./instructionUtils";

interface WithdrawTreasuryAccounts {
  authority: string;
  globalState: string;
  globalStateBump: number;
  treasuryVault: string;
  treasuryVaultBump: number;
  recipient: string;
  systemProgram: string;
}

interface WithdrawTreasuryResponse {
  instruction: EncodedInstruction;
  accounts: WithdrawTreasuryAccounts;
}

const DEFAULT_CLUSTER = process.env.NEXT_PUBLIC_SOLANA_CLUSTER ?? "devnet";

export function AdminWithdrawTreasuryPanel() {
  const { connection } = useConnection();
  const { publicKey, connected, sendTransaction } = useWallet();

  const [recipient, setRecipient] = useState("");
  const [amountLamports, setAmountLamports] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<WithdrawTreasuryAccounts | null>(null);

  const buildExplorerUrl = useMemo(() => {
    return (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=${DEFAULT_CLUSTER}`;
  }, []);

  const parsedSolAmount = useMemo(() => {
    if (!amountLamports) {
      return null;
    }

    try {
      const lamports = BigInt(amountLamports.trim());
      if (lamports <= BigInt(0)) {
        return null;
      }
      const sol = Number(lamports) / LAMPORTS_PER_SOL;
      return Number.isFinite(sol) ? sol : null;
    } catch {
      return null;
    }
  }, [amountLamports]);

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
      const payload = {
        authority: publicKey.toBase58(),
        recipient: recipient.trim(),
        amountLamports: amountLamports.trim(),
      };

      const response = await fetch("/api/admin/treasury/withdraw", {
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

      const body = (await response.json()) as WithdrawTreasuryResponse;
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
      console.error("Withdraw treasury transaction failed", submitError);
      setError(submitError instanceof Error ? submitError.message : String(submitError));
    } finally {
      setIsSubmitting(false);
    }
  }, [connection, publicKey, sendTransaction, recipient, amountLamports]);

  return (
    <section className="flex h-full w-full flex-col gap-6 rounded-2xl border border-slate-700 bg-slate-950/80 p-8 shadow-[0_0_30px_rgba(14,116,144,0.18)]">
      <header className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold text-white">Withdraw Treasury</h2>
        <p className="text-sm text-cyan-100/70">
          Moves lamports from the program treasury PDA to the specified recipient account.
        </p>
      </header>

      <form className="flex flex-1 flex-col gap-4" onSubmit={handleSubmit}>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-cyan-100/80">Recipient Wallet</span>
          <input
            type="text"
            value={recipient}
            onChange={(event) => setRecipient(event.target.value)}
            placeholder="destination public key"
            className="rounded-md border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-cyan-100 placeholder:text-cyan-200/40 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
            required
            autoComplete="off"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-cyan-100/80">Amount (lamports)</span>
          <input
            type="text"
            inputMode="numeric"
            pattern="^[0-9]+$"
            value={amountLamports}
            onChange={(event) => setAmountLamports(event.target.value)}
            placeholder="integer lamport amount"
            className="rounded-md border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-cyan-100 placeholder:text-cyan-200/40 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
            required
            autoComplete="off"
          />
          {parsedSolAmount !== null ? (
            <span className="text-xs text-cyan-200/60">
              ≈ {parsedSolAmount.toLocaleString(undefined, { maximumFractionDigits: 6 })} SOL
            </span>
          ) : null}
        </label>

        {error ? (
          <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200/90">
            {error}
          </div>
        ) : null}

        {signature ? (
          <div className="space-y-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
            <div>
              <p className="font-medium">Withdrawal confirmed</p>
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
                <dt className="text-xs uppercase tracking-wide text-cyan-200/50">Treasury Vault PDA</dt>
                <dd className="break-all font-mono text-xs">{accounts.treasuryVault}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-cyan-200/50">Recipient Wallet</dt>
                <dd className="break-all font-mono text-xs">{accounts.recipient}</dd>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-xs uppercase tracking-wide text-cyan-200/50">Global State Bump</dt>
                  <dd className="font-mono text-xs">{accounts.globalStateBump}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-cyan-200/50">Treasury Bump</dt>
                  <dd className="font-mono text-xs">{accounts.treasuryVaultBump}</dd>
                </div>
              </div>
            </dl>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={!connected || !publicKey || isSubmitting}
          className="mt-auto inline-flex items-center justify-center rounded-md bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:bg-cyan-400/40"
        >
          {isSubmitting ? "Submitting..." : "Withdraw"}
        </button>
      </form>
    </section>
  );
}
