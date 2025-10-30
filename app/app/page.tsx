import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-zinc-50 px-6 text-center text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <h1 className="text-4xl font-semibold">CreatorArt Toolkit</h1>
      <p className="max-w-xl text-base text-zinc-600 dark:text-zinc-400">
        Use the admin dashboard to connect the authority wallet, initialize on-chain state, and manage influencers for the CreatorArt canvas.
      </p>
      <Link
        href="/admin"
        className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-indigo-500"
      >
        Go to Admin Dashboard
      </Link>
    </main>
  );
}
