import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = { title: "Seite nicht gefunden – MobileReserve.digital" };

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-sm font-semibold text-primary">Fehler 404</p>
      <h1 className="text-2xl font-bold tracking-tight">Diese Seite gibt es nicht</h1>
      <p className="text-sm text-muted-foreground">Der Link ist vielleicht veraltet oder wurde nicht vollständig übernommen.</p>
      <Link href="/" className={buttonVariants()}>Zur Startseite</Link>
    </div>
  );
}
