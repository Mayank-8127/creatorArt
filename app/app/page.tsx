import Image from "next/image";
import { CreatorsShowcase } from "./components/CreatorsShowcase";
import { fetchCreatorsOverview, fetchPlatformOverview } from "@/app/lib/services/publicData";
import { formatCompactNumber, formatLamports, formatNumber, formatRelativeTime } from "@/app/lib/format";

export default async function Home() {
  const [platform, creators] = await Promise.all([
    fetchPlatformOverview(),
    fetchCreatorsOverview(),
  ]);

  const totalVolume = formatLamports(platform.global?.totalSpendLamports ?? "0", 2);
  const totalChanges = formatCompactNumber(platform.global?.totalChanges ?? 0);
  const totalCreators = formatNumber(platform.global?.numCreators ?? creators.length);
  const lastUpdated = formatRelativeTime(platform.global?.updatedAt ?? null);
  const topSpender = platform.topSpenders[0] ?? null;

  return (
    <main className="relative min-h-screen text-cyan-100">
      <section className="relative mx-auto flex max-w-6xl flex-col gap-16 px-4 pb-20 pt-24 sm:px-6 lg:flex-row lg:items-center lg:gap-20 lg:pb-28 lg:pt-4">
        <div className="max-w-2xl space-y-6">
          <span className="inline-flex items-center gap-2 rounded-md border border-cyan-500/40 bg-slate-950/80 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.35em] text-cyan-100/80">
            Collective Canvas
          </span>
          <h1 className="text-4xl font-bold leading-tight text-white sm:text-5xl lg:text-6xl">
            Co-create blockchain-native murals where every pixel has provenance.
          </h1>
          <p className="text-base text-cyan-100/80 md:text-lg">
            CreatorArt turns creator communities into on-chain builders. Fans pay a micro-fee to claim pixels, raising funds for the host while your Merkle-secured canvas updates live from Solana.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2 text-sm text-cyan-100/70">
            <span className="rounded-md border border-slate-700 bg-slate-950/70 px-3 py-1 text-cyan-100/80">
              Last indexed {lastUpdated}
            </span>
            {topSpender && (
              <span className="rounded-md border border-emerald-500/30 bg-slate-950/70 px-3 py-1 text-emerald-200/90">
                Top supporter {topSpender.wallet.slice(0, 4)}…{topSpender.wallet.slice(-4)} · {formatLamports(topSpender.totalLamports, 2)} ◎
              </span>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-4 pt-8 text-left text-sm sm:grid-cols-3">
            <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-4">
              <dt className="text-[11px] uppercase tracking-wide text-cyan-200/70">Total Volume</dt>
              <dd className="mt-2 text-2xl font-semibold text-white">{totalVolume} ◎</dd>
            </div>
            <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-4">
              <dt className="text-[11px] uppercase tracking-wide text-emerald-100/70">Pixels Placed</dt>
              <dd className="mt-2 text-2xl font-semibold text-white">{totalChanges}</dd>
            </div>
            <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-4 sm:col-span-1">
              <dt className="text-[11px] uppercase tracking-wide text-fuchsia-100/80">Creators Live</dt>
              <dd className="mt-2 text-2xl font-semibold text-white">{totalCreators}</dd>
            </div>
          </dl>
        </div>

        <div className="relative mx-auto w-full max-w-[420px]">
          <div className="relative aspect-square overflow-hidden rounded-3xl border border-slate-700 bg-slate-950/80">
            <Image
              src="/hero-visual.svg"
              alt="Visual mock of the collaborative canvas"
              fill
              sizes="(max-width: 1024px) 360px, 420px"
              className="object-contain"
              priority
            />
          </div>
          <div className="absolute -bottom-6 right-4 rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-xs text-cyan-100">
            <p className="font-semibold uppercase tracking-wide text-cyan-200/80">Live stats</p>
            <p className="mt-1 font-mono text-sm text-white">Last slot {platform.global?.lastSlot ? `#${formatNumber(platform.global.lastSlot)}` : "--"}</p>
          </div>
        </div>
      </section>

      <CreatorsShowcase creators={creators} />
    </main>
  );
}
