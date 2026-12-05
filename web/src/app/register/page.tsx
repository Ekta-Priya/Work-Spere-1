"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { useAuth } from "../providers";

const schema = z.object({
  displayName: z.string().trim().min(1, "Enter your name").max(100),
  organizationName: z.string().trim().min(1, "Enter your organization").max(120),
  email: z.string().email("Enter a valid work email"),
  password: z.string().min(12, "Use at least 12 characters").max(128)
    .regex(/[a-z]/, "Include a lowercase letter").regex(/[A-Z]/, "Include an uppercase letter").regex(/[0-9]/, "Include a number"),
});

export default function RegisterPage() {
  const { signUp } = useAuth();
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const parsed = schema.safeParse(Object.fromEntries(form.entries()));
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the form and try again.");
      return;
    }
    setPending(true);
    try {
      await signUp(parsed.data);
      router.replace("/dashboard");
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "We couldn't create your workspace.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-aside">
        <Link className="brand" href="/"><span className="brand-mark">W</span> worksphere</Link>
        <div className="aside-copy">
          <p className="eyebrow">A BETTER WAY TO BUILD</p>
          <h1>Bring the big picture and the next step into focus.</h1>
          <p>Start a workspace that helps your team make meaningful progress.</p>
        </div>
        <p className="aside-foot">Your projects. Your people. One clear direction.</p>
      </section>
      <section className="auth-content">
        <div className="auth-form-wrap">
          <p className="eyebrow">GET STARTED</p>
          <h2>Create your workspace</h2>
          <p className="muted">Set up your team space in just a moment.</p>
          <form onSubmit={submit} className="form-stack">
            <label htmlFor="displayName">Your name</label>
            <input id="displayName" name="displayName" autoComplete="name" required />
            <label htmlFor="organizationName">Organization</label>
            <input id="organizationName" name="organizationName" autoComplete="organization" required />
            <label htmlFor="email">Work email</label>
            <input id="email" name="email" type="email" autoComplete="email" required />
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="new-password" minLength={12} required aria-describedby="password-hint" />
            <p className="input-hint" id="password-hint">At least 12 characters, with upper/lowercase letters and a number.</p>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button-primary full-width" type="submit" disabled={pending}>
              {pending ? "Creating workspace…" : "Create workspace"}
            </button>
          </form>
          <p className="auth-switch">Already have an account? <Link href="/login">Sign in</Link></p>
          <p className="security-note"><span aria-hidden="true">⌑</span> Your workspace starts private by default.</p>
        </div>
      </section>
    </main>
  );
}
