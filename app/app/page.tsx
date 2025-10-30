import Link from "next/link";
import { CreatorsShowcase } from "./components/CreatorsShowcase";
import { fetchCreatorsOverview, fetchPlatformOverview } from "@/app/lib/services/publicData";
import { formatCompactNumber, formatLamports, formatNumber, formatRelativeTime } from "@/app/lib/format";

function pickTrendingCreator(creators: Awaited<ReturnType<typeof fetchCreatorsOverview>>) {
  const ranked = creators
    .filter((creator) => creator.metrics)
    .sort((a, b) => (b.metrics?.totalChanges ?? 0) - (a.metrics?.totalChanges ?? 0));
  return ranked[0] ?? null;
}

export default async function Home() {
  const [platform, creators] = await Promise.all([
    fetchPlatformOverview(),
    fetchCreatorsOverview(),
  ]);

  const trending = pickTrendingCreator(creators);
  const totalVolume = formatLamports(platform.global?.totalSpendLamports ?? "0", 2);
  const totalChanges = formatCompactNumber(platform.global?.totalChanges ?? 0);
  const totalCreators = formatNumber(platform.global?.numCreators ?? creators.length);
  const lastUpdated = formatRelativeTime(platform.global?.updatedAt ?? null);
  const topSpender = platform.topSpenders[0] ?? null;

  return (
    <main className="relative min-h-screen overflow-hidden bg-black text-cyan-100">
      <div
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(33,216,253,0.16),transparent_55%)]"
        aria-hidden="true"
      />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_bottom,rgba(126,87,255,0.14),transparent_60%)]" aria-hidden="true" />

      <section className="relative z-10 mx-auto flex max-w-6xl flex-col gap-10 px-4 pb-24 pt-28">
        <div className="grid gap-10 md:grid-cols-[3fr,2fr] md:items-start">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-cyan-400/40 bg-cyan-500/10 px-4 py-1 text-xs uppercase tracking-[0.3em] text-cyan-200/80">
              On-chain Canvas Live
            </span>
            <h1 className="mt-6 text-4xl font-bold leading-tight text-white sm:text-5xl">
              Shape the shared CreatorArt universe, one pixel transaction at a time.
            </h1>
            <p className="mt-4 max-w-2xl text-base text-cyan-100/80">
              Track influencer canvases synced from Solana, explore Merkle proofs streamed into MongoDB, and co-create with cryptographic certainty.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4 text-sm text-cyan-100/70">
              <span className="rounded-full border border-cyan-400/40 bg-cyan-500/10 px-3 py-1">
                Last sync {lastUpdated}
              </span>
              {topSpender && (
                <span className="rounded-full border border-violet-400/40 bg-violet-500/20 px-3 py-1">
                  Top spender {topSpender.wallet.slice(0, 4)}…{topSpender.wallet.slice(-4)} · {formatLamports(topSpender.totalLamports, 2)} ◎
                </span>
              )}
            </div>
            <div className="mt-10 flex flex-wrap gap-4">
              {trending ? (
                <Link
                  href={`/creators/${trending.username}`}
                  className="rounded-full border border-cyan-400/60 bg-cyan-500/20 px-6 py-3 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-400/40"
                >
                  Enter {trending.displayName}&apos;s canvas
                </Link>
              ) : null}
              <Link
                href="/admin"
                className="rounded-full border border-white/20 px-6 py-3 text-sm font-semibold text-white transition hover:border-white/40 hover:bg-white/10"
              >
                Admin control center
              </Link>
            </div>
          </div>

          <div className="rounded-3xl border border-cyan-500/30 bg-black/60 p-8 shadow-[0_0_50px_rgba(55,189,255,0.2)]">
            <h2 className="text-lg font-semibold text-white">Network pulse</h2>
            <p className="text-sm text-cyan-100/70">Realtime ledger mirrors of CreatorArt activity.</p>
            <dl className="mt-6 grid grid-cols-2 gap-6 text-sm">
              <div className="rounded-2xl border border-cyan-400/30 bg-cyan-500/10 p-4">
                <dt className="text-xs uppercase tracking-wide text-cyan-100/60">Total Volume</dt>
                <dd className="mt-1 text-2xl font-semibold text-white">{totalVolume} ◎</dd>
              </div>
              <div className="rounded-2xl border border-violet-400/30 bg-violet-500/10 p-4">
                <dt className="text-xs uppercase tracking-wide text-cyan-100/60">Total Changes</dt>
                <dd className="mt-1 text-2xl font-semibold text-white">{totalChanges}</dd>
              </div>
              <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4">
                <dt className="text-xs uppercase tracking-wide text-cyan-100/60">Creators Indexed</dt>
                <dd className="mt-1 text-2xl font-semibold text-white">{totalCreators}</dd>
              </div>
              <div className="rounded-2xl border border-fuchsia-400/30 bg-fuchsia-500/10 p-4">
                <dt className="text-xs uppercase tracking-wide text-cyan-100/60">Latest Block</dt>
                <dd className="mt-1 text-2xl font-semibold text-white">
                  {platform.global?.lastSlot ? `#${formatNumber(platform.global.lastSlot)}` : "--"}
                </dd>
              </div>
            </dl>
            <div className="mt-10">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-cyan-100/70">Top spenders</h3>
              <ul className="mt-4 space-y-3 text-xs text-cyan-100/70">
                {platform.topSpenders.slice(0, 5).map((spender) => (
                  <li
                    key={`${spender.wallet}-${spender.updatedAt}`}
                    className="flex items-center justify-between rounded-xl border border-cyan-500/30 bg-black/40 px-4 py-3"
                  >
                    <span className="font-mono text-sm text-white">
                      {spender.wallet.slice(0, 4)}…{spender.wallet.slice(-4)}
                    </span>
                    <span className="text-sm font-semibold text-cyan-100">
                      {formatLamports(spender.totalLamports, 2)} ◎
                    </span>
                  </li>
                ))}
                {platform.topSpenders.length === 0 && <li className="rounded-xl border border-cyan-500/20 bg-black/40 px-4 py-3">No spenders yet.</li>}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <CreatorsShowcase creators={creators} />
    </main>
  );
}
