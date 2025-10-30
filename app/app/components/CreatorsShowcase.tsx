"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { CreatorOverview } from "@/app/lib/services/publicData";
import { formatCompactNumber, formatLamports, formatNumber, formatRelativeTime, lamportsToNumber } from "@/app/lib/format";

const sortOptions = [
  { key: "momentum", label: "Most Active" },
  { key: "volume", label: "Top Volume" },
  { key: "price", label: "Lowest Entry Price" },
  { key: "recent", label: "Recently Updated" },
  { key: "leaf", label: "Deep Canvases" },
] as const;

type SortKey = (typeof sortOptions)[number]["key"];

function applySort(creators: CreatorOverview[], key: SortKey): CreatorOverview[] {
  const list = [...creators];
  switch (key) {
    case "momentum":
      return list.sort((a, b) => (b.metrics?.totalChanges ?? 0) - (a.metrics?.totalChanges ?? 0));
    case "volume":
      return list.sort((a, b) => lamportsToNumber(b.metrics?.totalSpendLamports ?? "0") - lamportsToNumber(a.metrics?.totalSpendLamports ?? "0"));
    case "price":
      return list.sort((a, b) => lamportsToNumber(a.metrics?.currentPriceLamports ?? "0") - lamportsToNumber(b.metrics?.currentPriceLamports ?? "0"));
    case "recent":
      return list.sort((a, b) => {
        const timeA = a.metrics?.updatedAt ? new Date(a.metrics.updatedAt).getTime() : 0;
        const timeB = b.metrics?.updatedAt ? new Date(b.metrics.updatedAt).getTime() : 0;
        return timeB - timeA;
      });
    case "leaf":
      return list.sort((a, b) => b.leafCount - a.leafCount);
    default:
      return list;
  }
}

export interface CreatorsShowcaseProps {
  creators: CreatorOverview[];
}

export function CreatorsShowcase({ creators }: CreatorsShowcaseProps) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("momentum");

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    const base = trimmed
      ? creators.filter((creator) =>
          [creator.username, creator.displayName, creator.description]
            .filter(Boolean)
            .some((field) => field?.toLowerCase().includes(trimmed)),
        )
      : creators;
    return applySort(base, sortKey);
  }, [creators, query, sortKey]);

  return (
    <section className="relative z-10 mx-auto max-w-6xl space-y-6 px-4 pb-20">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold text-white">Creators live on-chain</h2>
          <p className="text-sm text-cyan-100/70">
            Dive into canvases, replay Merkle updates, and mint the next history block.
          </p>
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search creators"
            className="w-full rounded-xl border border-cyan-500/40 bg-black/40 px-4 py-2 text-sm text-cyan-100 placeholder:text-cyan-200/40 focus:border-cyan-300 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 sm:w-64"
          />
          <label className="flex items-center gap-2 text-xs uppercase tracking-wide text-cyan-200/60">
            Sort
            <select
              value={sortKey}
              onChange={(event) => setSortKey(event.target.value as SortKey)}
              className="rounded-xl border border-cyan-500/40 bg-black/40 px-3 py-2 text-sm text-cyan-100 focus:border-cyan-300 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            >
              {sortOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((creator) => {
          const totalVolume = formatLamports(creator.metrics?.totalSpendLamports ?? "0", 2);
          const currentPrice = formatLamports(creator.metrics?.currentPriceLamports ?? "0", 2);
          const changes = creator.metrics?.totalChanges ?? 0;
          const momentum = formatCompactNumber(changes);
          const updated = formatRelativeTime(creator.metrics?.updatedAt);

          return (
            <article
              key={creator.username}
              className="group relative overflow-hidden rounded-2xl border border-cyan-500/30 bg-linear-to-br from-black/70 via-slate-950/80 to-cyan-950/60 p-px shadow-lg shadow-cyan-500/20 transition hover:border-cyan-300/70 hover:shadow-cyan-300/30"
            >
              <div className="rounded-2xl bg-black/80 p-6">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-lg font-semibold text-white">
                      {creator.displayName}
                    </h3>
                    <p className="text-xs uppercase tracking-wide text-cyan-200/70">@{creator.username}</p>
                  </div>
                  <span className="rounded-full border border-cyan-500/40 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-200">
                    {formatNumber(creator.leafCount)} nodes
                  </span>
                </div>
                {creator.description ? (
                  <p className="mt-3 line-clamp-2 text-sm text-cyan-100/70">
                    {creator.description}
                  </p>
                ) : (
                  <p className="mt-3 text-sm italic text-cyan-100/40">No lore submitted yet.</p>
                )}

                <div className="mt-5 grid grid-cols-2 gap-4 text-cyan-100/80">
                  <div>
                    <p className="text-xs uppercase tracking-wide text-cyan-200/50">Total Volume</p>
                    <p className="text-base font-semibold text-white">{totalVolume} ◎</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-cyan-200/50">Floor Price</p>
                    <p className="text-base font-semibold text-white">{currentPrice} ◎</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-cyan-200/50">Change Count</p>
                    <p className="text-base font-semibold text-white">{momentum}</p>
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-wide text-cyan-200/50">Last Update</p>
                    <p className="text-base font-semibold text-white">{updated}</p>
                  </div>
                </div>

                <div className="mt-6 flex items-center justify-between">
                  <div className="text-xs text-cyan-200/60">
                    Escrow: {formatLamports(creator.pendingEscrowLamports, 2)} ◎
                  </div>
                  <Link
                    href={`/creators/${creator.username}`}
                    className="rounded-full border border-cyan-400/60 bg-cyan-500/20 px-4 py-2 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-400/40"
                  >
                    Enter Canvas
                  </Link>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {filtered.length === 0 && (
        <div className="rounded-2xl border border-cyan-500/30 bg-black/60 p-10 text-center text-cyan-100/70">
          No creators found. Try a different query.
        </div>
      )}
    </section>
  );
}
