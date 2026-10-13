"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthShell, Field } from "@/components/auth-shell";
import { auth } from "@/lib/firebase";
import { sendPasswordResetEmail } from "firebase/auth";
import { errorText } from "@/lib/errors";
import { useTranslations } from "next-intl";

export default function ForgotPasswordPage() {
  const t = useTranslations("forgot");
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
      setErrorMessage(errorText(error, t("failed")));
      setStatus("error");
    }
  };

  return (
    <AuthShell
      title={t("title")}
      subtitle={t("subtitle")}
    >
      {status === "success" ? (
        <div role="status" className="rounded-xl border border-success/25 bg-success/10 p-4 text-sm text-success">
          {t("sent", { email })}
        </div>
      ) : (
        <form onSubmit={handleReset} className="space-y-4">
          <Field label={t("email")} htmlFor="email">
            <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          {status === "error" && <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">{errorMessage}</p>}
          <Button size="lg" type="submit" disabled={status === "loading"} loading={status === "loading"} className="w-full">
            {status === "loading" ? t("sending") : t("send")}
          </Button>
        </form>
      )}
      <Link href="/" className="inline-block text-sm font-medium text-muted-foreground hover:text-foreground">{t("back")}</Link>
    </AuthShell>
  );
}
