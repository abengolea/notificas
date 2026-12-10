"use client";

import Link from "next/link";
import { Wallet } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  individualSaldoCallout,
  walletHrefForNeed,
  type IndividualSaldoCallout,
} from "@/lib/envios";

type EnviosSaldoCalloutProps = {
  saldo: number;
  needed: number;
  walletHref?: string;
  /** Compacto: solo el aviso, sin el recuento cuando sí hay saldo. */
  onlyIfBlocked?: boolean;
};

export function EnviosSaldoCallout({
  saldo,
  needed,
  walletHref = "/dashboard/billetera",
  onlyIfBlocked = false,
}: EnviosSaldoCalloutProps) {
  const msg: IndividualSaldoCallout = individualSaldoCallout(saldo, needed);
  if (onlyIfBlocked && msg.kind === "ok") return null;

  const href = walletHrefForNeed(msg.need, walletHref);
  const blocked = msg.kind !== "ok";

  return (
    <div
      role={blocked ? "alert" : "status"}
      className={
        blocked
          ? "rounded-lg border border-amber-500/40 bg-amber-50 px-3 py-3 text-amber-950 dark:bg-amber-950/40 dark:text-amber-50"
          : "rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
      }
    >
      <div className="flex gap-3">
        <Wallet className={`mt-0.5 h-5 w-5 shrink-0 ${blocked ? "text-amber-800 dark:text-amber-100" : ""}`} />
        <div className="min-w-0 flex-1 space-y-2">
          <p className={`font-medium leading-snug ${blocked ? "text-base" : "text-sm"}`}>{msg.title}</p>
          <p className="text-sm leading-snug opacity-90">{msg.body}</p>
          {blocked ? (
            <div className="flex flex-col gap-2 pt-1 sm:flex-row">
              <Button asChild className="min-h-11 w-full sm:w-auto">
                <Link href={href}>
                  {msg.need === 2 ? "Comprar 2 envíos" : "Comprar envíos"}
                </Link>
              </Button>
              {msg.need === 2 ? (
                <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
                  <Link href={walletHrefForNeed(1, walletHref)}>Comprar 1 solo</Link>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
