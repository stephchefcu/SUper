"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { auth } from "@/lib/firebase";
import { sendPasswordResetEmail } from "firebase/auth";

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
    } catch (error: any) {
      console.error(error);
      setErrorMessage(error.message || "Failed to send reset email");
      setStatus("error");
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center space-y-2">
          <h1 className="text-4xl font-black tracking-tight">
            <span className="text-primary">SU</span>
            <span>per</span>
          </h1>
          <h2 className="text-2xl font-bold tracking-tight mt-4">Reset your password</h2>
          <p className="text-sm text-muted-foreground mt-2">
            Enter the email address associated with your account and we&apos;ll send you a link to reset your password.
          </p>
        </div>

        {status === "success" ? (
          <div className="p-4 bg-secondary text-secondary-foreground rounded-xl text-center font-medium">
            Password reset link sent! Check your inbox.
          </div>
        ) : (
          <form onSubmit={handleReset} className="space-y-6">
            <div className="space-y-2">
              <Input
                type="email"
                placeholder="Email Address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="rounded-2xl h-14 px-6 border-border focus-visible:ring-primary"
              />
            </div>
            
            {status === "error" && (
              <p className="text-destructive text-sm font-medium">{errorMessage}</p>
            )}

            <Button 
              type="submit" 
              disabled={status === "loading" || !email}
              className="w-full btn-spring rounded-2xl h-14 text-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {status === "loading" ? "Sending..." : "Send Reset Link"}
            </Button>
          </form>
        )}

        <div className="text-center">
          <Link href="/" className="font-semibold text-muted-foreground hover:text-foreground hover:underline btn-spring inline-block">
            Return to Login
          </Link>
        </div>
      </div>
    </div>
  );
}
