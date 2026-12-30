"use client";

import { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardFooter } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button, buttonVariants } from "@/components/ui/button";
import { Loader2, Lock, CheckCircle2 } from "lucide-react";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  // Only a definite answer hides the form; without connection the server still checks on submit.
  const [linkState, setLinkState] = useState<"checking" | "valid" | "invalid">(token ? "checking" : "invalid");
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    fetch("/api/auth/reset/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
    })
      .then(async response => response.ok ? (await response.json()).valid !== false : true)
      .catch(() => true)
      .then(valid => { if (!controller.signal.aborted) setLinkState(valid ? "valid" : "invalid"); });
    return () => controller.abort();
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!token) {
      setError("Kein gültiger Link. Bitte fordern Sie einen neuen Link an.");
      return;
    }
    if (password.length < 12) {
      setError("Passwort muss mindestens 12 Zeichen lang sein.");
      return;
    }
    if (new TextEncoder().encode(password).byteLength > 72) {
      setError("Passwort darf höchstens 72 Zeichen lang sein. Umlaute und Sonderzeichen zählen mehrfach.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Die Passwörter stimmen nicht überein.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json();
      if (res.ok) {
        setSuccess(true);
      } else {
        setError(data.error || "Ein Fehler ist aufgetreten.");
      }
    } catch {
      setError("Netzwerkfehler. Bitte versuchen Sie es erneut.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md z-10 relative">
      <div className="text-center mb-8 flex flex-col items-center">
        <h1 className="text-3xl font-extrabold tracking-tight text-foreground drop-shadow-sm">
          Neues Passwort vergeben
        </h1>
        <p className="text-foreground/80 mt-2 font-medium tracking-wide text-sm">
          MobileReserve.digital
        </p>
      </div>

      <Card className="shadow-2xl border-white/40 dark:border-white/5 glass-panel rounded-2xl overflow-hidden">
        {success ? (
          <CardContent className="py-10 flex flex-col items-center text-center gap-3">
            <CheckCircle2 className="h-12 w-12 text-green-700 dark:text-green-400" />
            <p className="text-foreground font-medium">
              Ihr Passwort wurde erfolgreich geändert.
            </p>
            <Link href="/" className={buttonVariants({ className: "mt-2" })}>Zur Anmeldung</Link>
          </CardContent>
        ) : linkState === "checking" ? (
          <CardContent className="flex justify-center py-10" role="status" aria-label="Link wird geprüft"><Loader2 className="h-8 w-8 animate-spin text-primary" /></CardContent>
        ) : linkState === "invalid" ? (
          <CardContent className="py-10 flex flex-col items-center text-center gap-3">
            <p className="text-sm font-medium p-3 rounded-lg bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-300">
              Der Link ist ungültig oder abgelaufen. Bitte fordern Sie auf der Anmeldeseite über „Passwort vergessen?“ einen neuen Link an.
            </p>
            <Link href="/" className={buttonVariants({ variant: "outline", className: "mt-2" })}>Zur Anmeldung</Link>
          </CardContent>
        ) : (
          <form onSubmit={handleSubmit}>
            <CardHeader className="pb-2">
              <p className="text-sm text-muted-foreground">
                Bitte geben Sie Ihr neues Passwort ein.
              </p>
            </CardHeader>
            <CardContent className="space-y-4 pt-4 pb-6">
              <div className="space-y-2">
                <Label htmlFor="new-password" className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                  Neues Passwort
                </Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 h-5 w-5 text-muted-foreground" />
                  <Input
                    id="new-password"
                    type="password"
                    placeholder="Mindestens 12 Zeichen"
                    className="pl-10 bg-background/50 rounded-xl"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={12}
                    maxLength={200}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password" className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                  Passwort bestätigen
                </Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 h-5 w-5 text-muted-foreground" />
                  <Input
                    id="confirm-password"
                    type="password"
                    placeholder="Passwort wiederholen"
                    className="pl-10 bg-background/50 rounded-xl"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={12}
                    maxLength={200}
                  />
                </div>
              </div>
              {error && (
                <p role="alert" className="text-sm font-medium p-3 rounded-lg bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-300">
                  {error}
                </p>
              )}
            </CardContent>
            <CardFooter className="pt-4 pb-6">
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : "Passwort speichern"}
              </Button>
            </CardFooter>
          </form>
        )}
      </Card>

      <div className="mt-8 flex items-center justify-center text-sm text-muted-foreground">
        <Link href="/" className="hover:text-primary transition-colors">
          Zurück zur Anmeldung
        </Link>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen relative flex items-center justify-center bg-background p-4 overflow-hidden">
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary/20 dark:bg-primary/10 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-[400px] h-[400px] bg-chart-2/20 dark:bg-chart-2/10 rounded-full blur-[140px] pointer-events-none" />
      <Suspense
        fallback={
          <div className="flex justify-center items-center h-[50vh]">
            <Loader2 className="h-10 w-10 animate-spin text-primary" />
          </div>
        }
      >
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}
