"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { pageTitle } from "@/lib/pageTitles";

/** Every page is a client component without own metadata; screen readers and tabs still need distinct titles. */
export function PageTitle() {
  const pathname = usePathname();
  const { user, isLoading } = useAuth();
  const title = isLoading ? null : pageTitle(pathname, user?.role);
  useEffect(() => {
    if (!title) return;
    const apply = () => { if (document.title !== title) document.title = title; };
    apply();
    // The layout's own title may be written to the head after this effect has run.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [title]);
  return null;
}
