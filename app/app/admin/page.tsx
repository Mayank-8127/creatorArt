import { AdminAddInfluencerPanel } from "./AdminAddInfluencerPanel";
import { AdminUpdateInfluencerWalletPanel } from "./AdminUpdateInfluencerWalletPanel";
import { AdminWithdrawTreasuryPanel } from "./AdminWithdrawTreasuryPanel";
import { AdminInitializePanel } from "./AdminInitializePanel";

export const metadata = {
  title: "CreatorArt Admin",
};

export default function AdminPage() {
  return (
    <main className="min-h-screen bg-zinc-50 py-16 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-6">
        <div className="rounded-2xl border border-amber-300 bg-amber-50/80 px-6 py-4 text-sm text-amber-900 shadow-sm dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          Actions on this page only succeed when signed by the program authority wallet. Without that signature, transactions will be rejected on-chain.
        </div>
        <AdminAddInfluencerPanel />
        <AdminUpdateInfluencerWalletPanel />
        <AdminWithdrawTreasuryPanel />
        <AdminInitializePanel />
      </div>
    </main>
  );
}
