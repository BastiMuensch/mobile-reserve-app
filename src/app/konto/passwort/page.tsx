"use client";

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ChangePasswordForm } from '@/components/auth/ChangePasswordForm';
import { OtherSessionsCard } from '@/components/auth/OtherSessionsCard';
import { useAuth } from '@/components/AuthProvider';
import { buttonVariants } from '@/components/ui/button';

export default function PasswordPage() {
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  if (!user) return <div className="mx-auto max-w-xl p-8 text-sm text-muted-foreground">Bitte melden Sie sich an, um Ihr Passwort zu ändern.</div>;
  const isAuthority = user.role === 'SCHULAMT';
  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      <Link href={isAuthority ? '/schulamt' : '/'} className={buttonVariants({ variant: 'ghost', className: 'w-fit' })}><ArrowLeft className="size-4" />Zurück zur Übersicht</Link>
      <h1 className="text-2xl font-bold tracking-tight">Konto &amp; Sicherheit</h1>
      <ChangePasswordForm />
      <OtherSessionsCard hasPush={!isAuthority} />
    </div>
  );
}
