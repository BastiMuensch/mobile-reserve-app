"use client";

import { useAuth } from "./AuthProvider";
import Image from "next/image";
import { KeyRound, LogOut, Sun, Moon, UserRound } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { confirmUnsavedNavigation } from "@/hooks/useUnsavedChanges";

export function Navbar() {
  const { user, logout } = useAuth();
  const pathname = usePathname();

  if (!user || pathname.startsWith('/schulamt')) return null;

  let roleColorClass = "text-primary";
  if (user.role === "TEACHER") {
    roleColorClass = "text-orange-700 dark:text-orange-400";
  } else if (user.role === "SCHOOL") {
    roleColorClass = "text-blue-600 dark:text-blue-500";
  }

  return (<>
    <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-lg focus:bg-card focus:p-3">Zum Inhalt springen</a>
    <nav aria-label="Konto" className="w-full mx-auto sticky top-0 z-50 border-b border-border bg-card px-3 sm:px-6">
      <div className="max-w-7xl mx-auto">
        <div className="flex justify-between h-16 items-center">
          <div className={`flex min-w-0 items-center gap-1 sm:gap-2 font-bold text-xs min-[360px]:text-base sm:text-xl tracking-tight ${roleColorClass}`}>
            <Image src="/logo_transparent.png" alt="MobileReserve.digital Logo" width={32} height={32} className="h-8 w-auto drop-shadow-md transition-all duration-300" priority />
            <span>MobileReserve<span className="text-foreground">.digital</span></span>
          </div>
          
          <div className="flex items-center gap-4">
            {user ? (
              <div className="flex shrink-0 items-center gap-0 sm:gap-4">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    const isDark = document.documentElement.classList.contains('dark');
                    if (isDark) {
                      document.documentElement.classList.remove('dark');
                      localStorage.theme = 'light';
                    } else {
                      document.documentElement.classList.add('dark');
                      localStorage.theme = 'dark';
                    }
                    // trigger re-render of this icon
                    window.dispatchEvent(new Event('theme-change'));
                  }}
                  aria-label="Dunkelmodus umschalten"
                  title="Dunkelmodus umschalten"
                >
                  <Sun className="h-5 w-5 hidden dark:block text-muted-foreground hover:text-amber-400" />
                  <Moon className="h-5 w-5 block dark:hidden text-muted-foreground hover:text-primary" />
                </Button>
                <div className="hidden lg:flex flex-col text-right gap-0.5">
                  <span className="text-sm font-semibold text-foreground">
                    {user.role === "SCHULAMT" ? (user.name || "Schulamt") : user.school?.name}
                  </span>
                  <span className="text-xs text-muted-foreground font-medium">
                    {user.email || 'Angemeldet'}
                  </span>
                </div>
                {user.role === "TEACHER" && (
                  <Link href="/lehrkraft/profil" aria-label="Mein Profil" title="Mein Profil" className={buttonVariants({ variant: "ghost", size: "icon", className: "text-muted-foreground" })}>
                    <UserRound className="size-4" />
                  </Link>
                )}
                {(user.role === "SCHOOL" || user.role === "TEACHER") && (
                  <Link href="/konto/passwort" aria-label="Passwort & Geräte" title="Passwort & Geräte" className={buttonVariants({ variant: "ghost", size: "icon", className: `text-muted-foreground ${user.role === "TEACHER" ? "hidden sm:inline-flex" : ""}` })}>
                    <KeyRound className="size-4" />
                  </Link>
                )}
                <Button variant="ghost" size="icon" onClick={() => { if (confirmUnsavedNavigation()) void logout(); }} aria-label="Abmelden" title="Abmelden" className="hover:bg-destructive/10 hover:text-destructive">
                  <LogOut className="h-5 w-5 text-muted-foreground hover:text-red-500 transition-colors" />
                </Button>
              </div>
            ) : null}
          </div>
        </div>
        {user.role === "SCHOOL" && (
          <div className="grid grid-cols-3 gap-1 pb-2 sm:flex" role="navigation" aria-label="Schulportal">
            {[{ href: "/", label: "Bedarfe & Vertretungen", short: "Bedarfe" }, { href: "/schule/reserven", label: "Unsere Mobilen Reserven", short: "Reserven" }, { href: "/schule/profil", label: "Schulprofil", short: "Schulprofil" }].map(item => (
              <Link key={item.href} href={item.href} aria-current={pathname === item.href ? "page" : undefined} aria-label={item.label} className={`flex min-h-11 items-center justify-center rounded-lg px-2 py-2 text-center text-sm sm:shrink-0 sm:px-3 font-medium transition-colors ${pathname === item.href ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                <span className="sm:hidden">{item.short}</span><span className="hidden sm:inline">{item.label}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </nav>
  </>);
}
