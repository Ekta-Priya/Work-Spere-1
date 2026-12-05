"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "./providers";

export default function HomePage() {
  const { ready, authenticated } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready) router.replace(authenticated ? "/dashboard" : "/login");
  }, [ready, authenticated, router]);
  return <main className="loading-screen" aria-live="polite">
    <span className="brand-mark">W</span>
    <p>{ready ? "Preparing your workspace…" : "Checking your secure session…"}</p>
    <Link href="/login">Continue to sign in</Link>
  </main>;
}
