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

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#010915] text-cyan-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(21,233,255,0.22),transparent_60%)]" aria-hidden="true" />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,rgba(12,74,110,0.35),transparent_45%,rgba(91,33,182,0.25))]" aria-hidden="true" />
      <div className="pointer-events-none absolute -top-64 left-1/2 h-[500px] w-[500px] -translate-x-1/2 rounded-full bg-cyan-500/20 blur-3xl" aria-hidden="true" />

      <div className="relative z-10 mx-auto flex max-w-6xl flex-col gap-12 px-4 pb-20 pt-28">
        <header className="grid gap-8 lg:grid-cols-[2fr,1fr]">
          <section className="rounded-3xl border border-cyan-500/40 bg-black/60 p-8 shadow-[0_0_60px_rgba(21,233,255,0.25)]">
            <p className="text-xs uppercase tracking-[0.35em] text-cyan-200/70">Creator Canvas</p>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-4xl font-bold text-white sm:text-5xl">{profile.displayName}</h1>
                <p className="mt-1 text-sm text-cyan-100/70">@{profile.username}</p>
              </div>
              <Link
                href="/"
                className="rounded-full border border-cyan-300/30 bg-cyan-400/10 px-5 py-2 text-sm font-semibold text-cyan-100 transition hover:border-cyan-200/60 hover:bg-cyan-400/20"
              >
                Back to discover
              </Link>
            </div>
            <p className="mt-6 max-w-2xl text-sm leading-relaxed text-cyan-100/80">
              {profile.description
                ? profile.description
                : "This creator has not published a description yet, but their pixels tell the story."}
            </p>

            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <article className="rounded-2xl border border-cyan-500/40 bg-cyan-500/10 p-4">
                <p className="text-xs uppercase tracking-wide text-cyan-100/60">Total Volume</p>
                <p className="mt-2 text-2xl font-semibold text-white">{totalVolume} ◎</p>
                <p className="text-xs text-cyan-100/50">Lifetime spend committed to this canvas.</p>
              </article>
              <article className="rounded-2xl border border-violet-500/30 bg-violet-500/10 p-4">
                <p className="text-xs uppercase tracking-wide text-violet-100/70">Total Changes</p>
                <p className="mt-2 text-2xl font-semibold text-white">{formatNumber(totalChanges)}</p>
                <p className="text-xs text-violet-100/60">Pixels evolved across the collection.</p>
              </article>
              <article className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                <p className="text-xs uppercase tracking-wide text-emerald-100/70">Live Mint Price</p>
                <p className="mt-2 text-2xl font-semibold text-white">{currentPrice} ◎</p>
                <p className="text-xs text-emerald-100/60">Cost for the next pixel placement.</p>
              </article>
              <article className="rounded-2xl border border-cyan-500/30 bg-cyan-500/10 p-4">
                <p className="text-xs uppercase tracking-wide text-cyan-100/70">Tracked Leaves</p>
                <p className="mt-2 text-2xl font-semibold text-white">{profile.leafCount}</p>
                <p className="text-xs text-cyan-100/60">Indexed pixels ready for editing.</p>
              </article>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-4 text-xs uppercase tracking-wide text-cyan-100/60">
              <span className="rounded-full border border-cyan-400/40 bg-cyan-500/10 px-3 py-1">Last update {lastUpdated}</span>
              <span className="rounded-full border border-white/20 bg-white/5 px-3 py-1">Escrow buffer {escrowBuffer} ◎</span>
            </div>
          </section>

          <aside className="flex flex-col gap-4">
            <section className="rounded-3xl border border-cyan-500/40 bg-black/60 p-6">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-cyan-100/70">Creator Overview</h2>
              <dl className="mt-4 space-y-3 text-sm text-cyan-100/70">
                <div className="flex items-center justify-between gap-3">
                  <dt className="uppercase tracking-wide text-xs text-cyan-100/50">Active wallet</dt>
                  <dd className="font-mono text-cyan-100">{activeWalletPreview}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="uppercase tracking-wide text-xs text-cyan-100/50">Pending escrow</dt>
                  <dd className="font-semibold text-white">{escrowBuffer} ◎</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="uppercase tracking-wide text-xs text-cyan-100/50">Last synced</dt>
                  <dd className="text-cyan-100/80">{lastUpdated}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="uppercase tracking-wide text-xs text-cyan-100/50">Signature</dt>
                  <dd className="text-cyan-100/80">
                    {profile.metrics?.lastSignature ? profile.metrics.lastSignature.slice(0, 10) + "…" : "—"}
                  </dd>
                </div>
              </dl>
            </section>
          </aside>
        </header>

        <CanvasWorkspace username={profile.username} initialProfile={profile} />
      </div>
    </main>
  );
}
