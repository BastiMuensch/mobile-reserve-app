"use client";

import { useState } from 'react';
import { Loader2, MonitorSmartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { handleUnauthorized } from '@/lib/authClient';
import { getGrantedPushSubscription, hasGrantedPushPermission } from '@/lib/pushClient';

async function currentPushEndpoint(): Promise<string | undefined> {
  try {
    if (!('serviceWorker' in navigator) || !hasGrantedPushPermission()) return undefined;
    const registration = await navigator.serviceWorker.getRegistration();
    return registration ? (await getGrantedPushSubscription(registration))?.endpoint : undefined;
  } catch {
    return undefined;
  }
}

export function OtherSessionsCard({ hasPush }: { hasPush: boolean }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const revoke = async () => {
    if (busy) return;
    if (!await confirm({
      title: 'Alle anderen Geräte abmelden?',
      description: `Sie bleiben nur auf diesem Gerät angemeldet.${hasPush ? ' Push-Nachrichten müssen auf den anderen Geräten danach neu aktiviert werden.' : ''}`,
      confirmLabel: 'Andere Geräte abmelden',
    })) return;
    setBusy(true); setError(''); setSuccess(false);
    try {
      const keepPushEndpoint = await currentPushEndpoint();
      const response = await fetch('/api/auth/logout-others', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keepPushEndpoint }),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 401) { handleUnauthorized(); return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) { setError(body?.error || 'Die anderen Geräte konnten nicht abgemeldet werden.'); return; }
      setSuccess(true);
    } catch {
      setError('Die anderen Geräte konnten nicht abgemeldet werden. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><MonitorSmartphone className="size-5" /><h2>Andere Geräte abmelden</h2></CardTitle>
        <p className="text-sm text-muted-foreground">Nutzen Sie dies, wenn ein Gerät verloren ging oder Sie sich an einem fremden Gerät nicht abgemeldet haben.</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button type="button" variant="outline" disabled={busy} onClick={() => void revoke()}>{busy && <Loader2 className="animate-spin" />}Alle anderen Geräte abmelden</Button>
        {success && <p role="status" className="text-sm text-green-700 dark:text-green-400">Alle anderen Geräte wurden abgemeldet.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
