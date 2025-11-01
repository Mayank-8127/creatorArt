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
    <section id="creators" className="relative z-10 mx-auto max-w-6xl space-y-6 px-4 pb-20">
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
            className="w-full rounded-md border border-slate-700 bg-slate-950/80 px-4 py-2 text-sm text-cyan-100 placeholder:text-cyan-200/40 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 sm:w-64"
          />
          <label className="flex w-full items-center justify-between gap-3 text-xs uppercase tracking-wide text-cyan-200/60 sm:w-auto">
            <span>Sort</span>
            <select
              value={sortKey}
              onChange={(event) => setSortKey(event.target.value as SortKey)}
              className="w-44 rounded-md border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-cyan-100 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 sm:w-44"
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
            <Link
              key={creator.username}
              href={`/creators/${creator.username}`}
              className="group relative block overflow-hidden rounded-2xl border border-slate-700 bg-slate-950/80 transition hover:border-cyan-400/50 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
            >
              <article className="rounded-2xl border border-transparent bg-black/70 p-6 transition group-hover:border-cyan-500/30">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-lg font-semibold text-white">
                      {creator.displayName}
                    </h3>
                    <p className="text-xs uppercase tracking-wide text-cyan-200/70">@{creator.username}</p>
                  </div>
                  <span className="rounded-md border border-cyan-500/30 bg-slate-950/70 px-3 py-1 text-xs font-medium text-cyan-200">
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

                <div className="mt-6 flex items-center justify-between text-xs text-cyan-200/60">
                  <span>Escrow: {formatLamports(creator.pendingEscrowLamports, 2)} ◎</span>
                  <span className="text-sm font-medium text-cyan-200 transition group-hover:text-cyan-100">
                    View canvas
                    {" ->"}
                  </span>
                </div>
              </article>
            </Link>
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
