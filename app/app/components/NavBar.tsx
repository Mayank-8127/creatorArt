"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useWalletStore, type WalletState } from "@/app/state/walletStore";

function truncateAddress(address: string): string {
  if (address.length <= 8) {
    return address;
  }
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function NavBar() {
  const { publicKey, connected, connecting, disconnect } = useWallet();
  const { setVisible } = useWalletModal();
  const setWallet = useWalletStore((state: WalletState) => state.setWallet);
  const [isHovering, setIsHovering] = useState(false);
  const pathname = usePathname();

  const displayAddress = useMemo(() => {
    if (!publicKey) {
      return null;
    }
    return truncateAddress(publicKey.toBase58());
  }, [publicKey]);

  const isAdminRoute = pathname?.startsWith("/admin") ?? false;
  const primaryLink = isAdminRoute
    ? { href: "/", label: "Home" }
    : { href: "/admin", label: "Creator Tools" };

  useEffect(() => {
    setWallet(publicKey ? publicKey.toBase58() : null, connected);
  }, [connected, publicKey, setWallet]);

  const handleWalletClick = () => {
    if (connected) {
      void disconnect();
    } else {
      setVisible(true);
    }
  };

  return (
    <header
      className={`sticky top-0 z-50 border-b border-slate-800/80 ${
        isAdminRoute ? "bg-slate-950" : "bg-slate-950/85 backdrop-blur-xl"
      }`}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <Link href="/" className="flex items-center gap-2 font-semibold text-cyan-100">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-cyan-500/40 bg-cyan-500/10 text-sm font-bold text-cyan-200">
            CA
          </span>
          <span className="text-lg tracking-wide">CreatorArt</span>
        </Link>

        <div className="flex items-center gap-4">
          <Link
            href={primaryLink.href}
            className="rounded-md border border-slate-600 px-4 py-2 text-sm font-semibold text-white transition hover:border-slate-400 hover:bg-white/5"
          >
            {primaryLink.label}
          </Link>
          <button
            type="button"
            onClick={handleWalletClick}
            onMouseEnter={() => setIsHovering(true)}
            onMouseLeave={() => setIsHovering(false)}
            onFocus={() => setIsHovering(true)}
            onBlur={() => setIsHovering(false)}
            className="group relative flex items-center gap-2 rounded-md border border-cyan-500/40 bg-slate-900 px-4 py-2 text-sm font-semibold text-cyan-100 transition hover:border-cyan-400/60 hover:bg-slate-800"
          >
            {connected && displayAddress ? (
              <>
                <span className="font-mono">{displayAddress}</span>
                <span className="text-[11px] uppercase tracking-wide text-cyan-200/70">
                  {isHovering ? "Disconnect" : "Connected"}
                </span>
              </>
            ) : (
              <>{connecting ? "Connecting" : "Connect Wallet"}</>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
