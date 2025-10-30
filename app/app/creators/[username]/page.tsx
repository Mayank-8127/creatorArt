import { notFound } from "next/navigation";
import Link from "next/link";
import { fetchCreatorOverview } from "@/app/lib/services/publicData";
import { formatLamports, formatNumber, formatRelativeTime } from "@/app/lib/format";
import { CanvasWorkspace } from "./workspace";

export default async function CreatorCanvasPage({ params }: { params: { username: string } }) {
  const profile = await fetchCreatorOverview(params.username);
  if (!profile) {
    notFound();
  }

  const totalVolume = formatLamports(profile.metrics?.totalSpendLamports ?? "0", 2);
  const totalChanges = profile.metrics?.totalChanges ?? 0;
  const lastUpdated = formatRelativeTime(profile.metrics?.updatedAt ?? null);

  return (
    <main className="relative min-h-screen overflow-hidden bg-black text-cyan-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(33,216,253,0.12),transparent_55%)]" aria-hidden="true" />
      <div className="relative z-10 mx-auto flex max-w-6xl flex-col gap-10 px-4 pb-16 pt-28">
        <div className="flex flex-col gap-6 rounded-3xl border border-cyan-500/30 bg-black/60 p-8 shadow-[0_0_50px_rgba(55,189,255,0.2)] lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-cyan-200/70">Creator Canvas</p>
            <h1 className="mt-3 text-3xl font-bold text-white sm:text-4xl">{profile.displayName}</h1>
            <p className="text-sm text-cyan-100/70">@{profile.username}</p>
            <p className="mt-4 max-w-xl text-sm text-cyan-100/80">
              {profile.description ? profile.description : "This creator has not published a description yet, but their pixels tell the story."}
            </p>
            <div className="mt-6 flex flex-wrap gap-4 text-sm text-cyan-100/70">
              <span className="rounded-full border border-cyan-400/40 bg-cyan-500/10 px-3 py-1">
                Total volume {totalVolume} ◎
              </span>
              <span className="rounded-full border border-violet-400/40 bg-violet-500/10 px-3 py-1">
                {formatNumber(totalChanges)} changes
              </span>
              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/10 px-3 py-1">
                {profile.leafCount} tracked leaves
              </span>
              <span className="rounded-full border border-white/20 px-3 py-1">Last update {lastUpdated}</span>
            </div>
          </div>
          <div className="flex flex-col items-start gap-4">
            <Link
              href="/"
              className="rounded-full border border-white/20 px-5 py-2 text-sm font-semibold text-white transition hover:border-white/40 hover:bg-white/10"
            >
              Back to discover
            </Link>
            <div className="text-xs text-cyan-100/60">
              Escrow buffer: {formatLamports(profile.pendingEscrowLamports, 2)} ◎
            </div>
          </div>
        </div>

        <CanvasWorkspace username={profile.username} initialProfile={profile} />
      </div>
    </main>
  );
}
