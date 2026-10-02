"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthShell, Field } from "@/components/auth-shell";
import { auth } from "@/lib/firebase";
import { sendPasswordResetEmail } from "firebase/auth";
import { errorText } from "@/lib/errors";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;

    setStatus("loading");
    try {
      await sendPasswordResetEmail(auth, email);
      setStatus("success");
    } catch (error) {
      console.error(error);
      setErrorMessage(errorText(error, "Failed to send reset email"));
      setStatus("error");
    }
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter the email you signed up with and we'll send you a link to choose a new password."
    >
      {status === "success" ? (
        <div role="status" className="rounded-xl border border-success/25 bg-success/10 p-4 text-sm text-success">
          If an account exists for {email}, a reset link is on its way. Check your inbox and spam folder.
        </div>
      ) : (
        <form onSubmit={handleReset} className="space-y-4">
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          {status === "error" && <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">{errorMessage}</p>}
          <Button size="lg" type="submit" disabled={status === "loading"} loading={status === "loading"} className="w-full">
            {status === "loading" ? "Sending…" : "Send reset link"}
          </Button>
        </form>
      )}
      <Link href="/" className="inline-block text-sm font-medium text-muted-foreground hover:text-foreground">Back to sign in</Link>
    </AuthShell>
  );
}
