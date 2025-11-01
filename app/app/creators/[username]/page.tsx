import { notFound } from "next/navigation";
import Link from "next/link";
import { fetchCreatorOverview } from "@/app/lib/services/publicData";
import { formatLamports, formatNumber, formatRelativeTime } from "@/app/lib/format";
import { CanvasWorkspace } from "./workspace";

export default async function CreatorCanvasPage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const profile = await fetchCreatorOverview(username);
  if (!profile) {
    notFound();
  }

  const totalVolume = formatLamports(profile.metrics?.totalSpendLamports ?? "0", 2);
  const totalChanges = profile.metrics?.totalChanges ?? 0;
  const lastUpdated = formatRelativeTime(profile.metrics?.updatedAt ?? null);
  const currentPrice = formatLamports(profile.metrics?.currentPriceLamports ?? "0", 3);
  const escrowBuffer = formatLamports(profile.pendingEscrowLamports, 2);
  const activeWalletPreview = profile.activeWallet
    ? `${profile.activeWallet.slice(0, 4)}…${profile.activeWallet.slice(-4)}`
    : "Not registered";
  const lastSignaturePreview = profile.metrics?.lastSignature
    ? `${profile.metrics.lastSignature.slice(0, 10)}…`
    : "—";

  return (
    <main className="relative min-h-screen text-cyan-100">
      <section className="mx-auto flex max-w-6xl flex-col gap-12 px-4 pb-20 pt-4 sm:px-6">
        <header className="rounded-2xl border border-slate-800 bg-slate-950/80 p-8">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="max-w-2xl space-y-5">
              <span className="inline-flex items-center gap-2 rounded-md border border-slate-800 bg-slate-950/70 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.35em] text-cyan-100/80">
                Creator Canvas
              </span>
              <div>
                <h1 className="text-4xl font-bold text-white sm:text-5xl">{profile.displayName}</h1>
                <p className="mt-1 text-sm text-cyan-100/70">@{profile.username}</p>
              </div>
              <p className="text-sm leading-relaxed text-cyan-100/80">
                {profile.description
                  ? profile.description
                  : "This creator has not published a description yet, but their pixels tell the story."}
              </p>
            </div>
            <Link
              href="/"
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-semibold text-white transition hover:border-cyan-400 hover:bg-cyan-500/10"
            >
              Back to discover
            </Link>
          </div>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <article className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-xs uppercase tracking-wide text-cyan-200/70">Total Volume</p>
              <p className="mt-2 text-2xl font-semibold text-white">{totalVolume} ◎</p>
              <p className="text-xs text-cyan-200/50">Lifetime spend committed to this canvas.</p>
            </article>
            <article className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-xs uppercase tracking-wide text-cyan-200/70">Total Changes</p>
              <p className="mt-2 text-2xl font-semibold text-white">{formatNumber(totalChanges)}</p>
              <p className="text-xs text-cyan-200/50">Pixels evolved across the collection.</p>
            </article>
            <article className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-xs uppercase tracking-wide text-cyan-200/70">Live Mint Price</p>
              <p className="mt-2 text-2xl font-semibold text-white">{currentPrice} ◎</p>
              <p className="text-xs text-cyan-200/50">Cost for the next pixel placement.</p>
            </article>
            <article className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-xs uppercase tracking-wide text-cyan-200/70">Tracked Leaves</p>
              <p className="mt-2 text-2xl font-semibold text-white">{profile.leafCount}</p>
              <p className="text-xs text-cyan-200/50">Indexed pixels ready for editing.</p>
            </article>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <article className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-xs uppercase tracking-wide text-cyan-200/70">Active wallet</p>
              <p className="mt-2 font-mono text-base text-cyan-100">{activeWalletPreview}</p>
              <p className="text-xs text-cyan-200/50">Address authorised for live edits.</p>
            </article>
            <article className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-xs uppercase tracking-wide text-cyan-200/70">Pending escrow</p>
              <p className="mt-2 text-2xl font-semibold text-white">{escrowBuffer} ◎</p>
              <p className="text-xs text-cyan-200/50">Funds held for upcoming updates.</p>
            </article>
            <article className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-xs uppercase tracking-wide text-cyan-200/70">Last synced</p>
              <p className="mt-2 text-base font-semibold text-white">{lastUpdated}</p>
              <p className="text-xs text-cyan-200/50">Time since indexer refresh.</p>
            </article>
            <article className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-xs uppercase tracking-wide text-cyan-200/70">Last signature</p>
              <p className="mt-2 font-mono text-base text-cyan-100">{lastSignaturePreview}</p>
              <p className="text-xs text-cyan-200/50">Latest Solana confirmation.</p>
            </article>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-4 text-xs uppercase tracking-wide text-cyan-100/60">
            <span className="rounded-md border border-slate-800 bg-slate-950/60 px-3 py-1">Last update {lastUpdated}</span>
            <span className="rounded-md border border-slate-800 bg-slate-950/60 px-3 py-1 text-emerald-200/90">Escrow buffer {escrowBuffer} ◎</span>
          </div>
        </header>

        <CanvasWorkspace username={profile.username} initialProfile={profile} />
      </section>
    </main>
  );
}
