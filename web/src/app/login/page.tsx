"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { useAuth } from "../providers";

const schema = z.object({ email: z.string().email(), password: z.string().min(1) });

export default function LoginPage() {
  const { signIn } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const parsed = schema.safeParse({ email, password });
    if (!parsed.success) {
      setError("Enter a valid email address and password.");
      return;
    }
    setPending(true);
    try {
      await signIn(parsed.data.email, parsed.data.password);
      router.replace("/dashboard");
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "We couldn't sign you in. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-aside">
        <Link className="brand" href="/"><span className="brand-mark">W</span> worksphere</Link>
        <div className="aside-copy">
          <p className="eyebrow">MAKE WORK FLOW</p>
          <h1>Good work happens when everyone moves together.</h1>
          <p>One calm place to plan projects, focus the team, and keep every detail in view.</p>
        </div>
        <p className="aside-foot">Built for teams that do their best work, together.</p>
      </section>
      <section className="auth-content">
        <div className="auth-form-wrap">
          <p className="eyebrow">WELCOME BACK</p>
          <h2>Sign in to your workspace</h2>
          <p className="muted">Pick up where your team left off.</p>
          <form onSubmit={submit} className="form-stack">
            <label htmlFor="email">Work email</label>
            <input id="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
            <label htmlFor="password">Password</label>
            <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button-primary full-width" type="submit" disabled={pending}>
              {pending ? "Signing you in…" : "Sign in"}
            </button>
          </form>
          <p className="auth-switch">New to WorkSphere? <Link href="/register">Create an account</Link></p>
          <p className="security-note"><span aria-hidden="true">⌑</span> Your workspace is private and protected.</p>
        </div>
      </section>
    </main>
  );
}
