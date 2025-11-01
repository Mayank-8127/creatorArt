import { AdminAddInfluencerPanel } from "./AdminAddInfluencerPanel";
import { AdminUpdateInfluencerWalletPanel } from "./AdminUpdateInfluencerWalletPanel";
import { AdminWithdrawTreasuryPanel } from "./AdminWithdrawTreasuryPanel";
import { AdminInitializePanel } from "./AdminInitializePanel";

export const metadata = {
  title: "CreatorArt Admin",
};

export default function AdminPage() {
  return (
    <main className="relative min-h-screen text-cyan-100">
      <section className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 pb-20 pt-4 sm:px-6">
        <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-6 py-4 text-sm text-amber-100 shadow-[0_0_30px_rgba(245,158,11,0.15)]">
          Actions on this page only succeed when signed by the program authority wallet. Without that signature, transactions will be rejected on-chain.
        </div>
        <div className="grid gap-8 lg:grid-cols-2">
          <AdminAddInfluencerPanel />
          <AdminUpdateInfluencerWalletPanel />
          <AdminWithdrawTreasuryPanel />
          <AdminInitializePanel />
        </div>
      </section>
    </main>
  );
}
