import { Prisma } from '@prisma/client';
import { prisma } from './prisma';

const MAX_ATTEMPTS = 6;

/**
 * Führt eine Serializable-Transaktion aus und wiederholt sie bei einem reinen
 * Serialisierungskonflikt (P2034). PostgreSQL meldet solche Konflikte auch dann, wenn zwei
 * Vorgänge verschiedene Datensätze betreffen; ein neuer Versuch liest den aktuellen Stand.
 *
 * `work` darf nur über `tx` schreiben: Mails werden darin eingereiht, Versand und Push
 * folgen erst nach dem Commit. Bleibt der Konflikt bestehen, wird P2034 weitergereicht.
 */
export async function runSerializable<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  options: { maxWait?: number; timeout?: number } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(work, { ...options, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      const conflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
      if (!conflict || attempt >= MAX_ATTEMPTS) throw error;
      // Zufällige Wartezeit, damit gleichzeitige Vorgänge nicht im Gleichschritt kollidieren.
      await new Promise(resolve => setTimeout(resolve, 20 + Math.random() * 60 * attempt));
    }
  }
}
